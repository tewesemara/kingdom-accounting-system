-- Aset tetap: nilai aset dan akumulasi penyusutan diambil dari jurnal transaksi dan saldo awal.
-- 1. Saldo awal akumulasi penyusutan untuk aset lama: "sudah disusutkan sampai tahun X" dengan akumulasi Rp Y.
--    Akumulasi boleh dikosongkan, maka dipakai akumulasi menurut jadwal. Sisa nilai yang dapat disusutkan
--    (harga perolehan - nilai sisa - akumulasi awal) dibagi ke tahun-tahun berikutnya mengikuti pola jadwal metode
--    yang dipilih, sehingga bila akumulasi awal sama dengan jadwal, angka tahun berikutnya tidak berubah.
--    Untuk aset yang dibeli sebelum saldo awal, akumulasi bisa diambil dari jurnal saldo awal (akun akumulasinya).
--    Cara menghitung dan memposting penyusutan per aset per tahun tidak berubah.
-- 2. Aset dari jurnal: jurnal umum atau saldo awal yang mendebit akun aset tetap (kode 1-2..., saldo normal debit)
--    muncul sebagai usulan aset baru. Tanggal, harga perolehan dan akun terisi dari jurnal; umur, nilai sisa dan metode
--    tetap diisi pengguna. Usulan bisa diabaikan (misalnya tanah). Jurnalnya tetap ditulis manual.

alter table public.fixed_assets
  add column opening_year integer,
  add column opening_accum numeric(20,2) not null default 0 check (opening_accum >= 0);
alter table public.fixed_assets
  add constraint fixed_assets_opening_check check (
    (opening_year is null and opening_accum = 0)
    or (opening_year is not null and opening_year >= extract(year from acquired_on)::integer and opening_accum <= cost - residual));

-- Rencana penyusutan aset setelah memperhitungkan saldo awal. Baris opening = akumulasi sebelum dicatat di KAS (tidak diposting).
create function kas_private.asset_plan(cost numeric, residual numeric, life integer, method text, acquired date,
  opening_year integer, opening_accum numeric)
returns table(year integer, amount numeric, opening boolean) language plpgsql immutable set search_path='' as $$
declare base numeric := cost - residual; remain numeric; later numeric; r record; n integer; i integer := 0; total numeric := 0; v numeric;
begin
 if opening_year is null then
   return query select s.year, s.amount, false from kas_private.depreciation_schedule(cost, residual, life, method, acquired) s order by s.year;
   return;
 end if;
 year := opening_year; amount := opening_accum; opening := true; return next;
 remain := base - opening_accum;
 if remain <= 0 then return; end if;
 select coalesce(sum(s.amount),0), count(*) into later, n
   from kas_private.depreciation_schedule(cost, residual, life, method, acquired) s where s.year > opening_year and s.amount > 0;
 if later <= 0 then
   year := opening_year + 1; amount := remain; opening := false; return next; return;
 end if;
 for r in select s.year, s.amount from kas_private.depreciation_schedule(cost, residual, life, method, acquired) s
          where s.year > opening_year and s.amount > 0 order by s.year loop
   i := i + 1;
   if i = n then v := remain - total; else v := round(r.amount * remain / later, 2); end if;
   total := total + v;
   year := r.year; amount := v; opening := false; return next;
 end loop;
end $$;

create function kas_private.asset_plan(a public.fixed_assets)
returns table(year integer, amount numeric, opening boolean) language sql stable set search_path='' as $$
 select p.year, p.amount, p.opening
 from kas_private.asset_plan(a.cost, a.residual, a.life_years, a.method, a.acquired_on, a.opening_year, a.opening_accum) p
$$;

-- Saldo awal akumulasi. through_year null = hapus saldo awal. accum null = pakai akumulasi menurut jadwal.
create function kas_private.set_asset_opening(target uuid, asset uuid, through_year integer, accum numeric)
returns void language plpgsql security definer set search_path='' as $$
declare a public.fixed_assets%rowtype; value numeric;
begin
 if not kas_private.can_company(target,'post') then raise exception 'not_allowed'; end if;
 select * into a from public.fixed_assets where id=asset and company_id=target for update;
 if not found then raise exception 'invalid_input'; end if;
 if exists (select 1 from public.fixed_asset_postings where asset_id=asset) then raise exception 'already_posted'; end if;
 if through_year is null then
   update public.fixed_assets set opening_year=null, opening_accum=0 where id=asset;
   return;
 end if;
 if through_year < extract(year from a.acquired_on)::integer or through_year > 9999 then raise exception 'invalid_input'; end if;
 value := coalesce(accum, (select coalesce(sum(s.amount),0) from kas_private.depreciation_schedule(a.cost,a.residual,a.life_years,a.method,a.acquired_on) s
                            where s.year <= through_year));
 if value < 0 or value > a.cost - a.residual then raise exception 'invalid_input'; end if;
 update public.fixed_assets set opening_year=through_year, opening_accum=round(value,2) where id=asset;
 perform kas_private.audit(target,'asset_opening',jsonb_build_object('id',asset,'year',through_year,'accum',round(value,2)));
end $$;

-- Jadwal per aset kini memakai rencana dengan saldo awal; kolom opening menandai baris saldo awal.
drop function public.kas_asset_schedule(uuid, uuid);
create function public.kas_asset_schedule(target uuid, asset uuid)
returns table(year integer, amount text, accumulated text, book_value text, entry_id uuid, opening boolean)
language sql stable set search_path='' as $$
 select s.year, s.amount::numeric(20,2)::text,
   (sum(s.amount) over (order by s.year))::numeric(20,2)::text,
   (a.cost - sum(s.amount) over (order by s.year))::numeric(20,2)::text,
   p.entry_id, s.opening
 from public.fixed_assets a
 cross join lateral kas_private.asset_plan(a) s
 left join public.fixed_asset_postings p on p.asset_id=a.id and p.year=s.year and not s.opening
 where a.id=asset and a.company_id=target
 order by s.year
$$;

create or replace function kas_private.depreciate(target uuid, asset uuid, fiscal_year integer)
returns uuid language plpgsql security definer set search_path='' as $$
declare a public.fixed_assets%rowtype; value numeric; entry uuid := gen_random_uuid();
begin
 if not kas_private.can_company(target,'post') then raise exception 'not_allowed'; end if;
 select * into a from public.fixed_assets where id=asset and company_id=target;
 if not found then raise exception 'invalid_input'; end if;
 if exists (select 1 from public.fixed_asset_postings where asset_id=asset and year=fiscal_year) then raise exception 'already_posted'; end if;
 select s.amount into value from kas_private.asset_plan(a) s where s.year=fiscal_year and not s.opening;
 if coalesce(value,0) <= 0 then raise exception 'nothing_to_post'; end if;
 perform kas_private.post(target, entry, make_date(fiscal_year,12,31), 'Penyusutan ' || a.name || ' tahun ' || fiscal_year,
   jsonb_build_array(jsonb_build_object('account_code',a.expense_account,'debit',round(value,2)::text,'credit','0'),
                     jsonb_build_object('account_code',a.accum_account,'debit','0','credit',round(value,2)::text)), 'adjusting', null);
 insert into public.fixed_asset_postings values (target, asset, fiscal_year, entry, round(value,2));
 return entry;
end $$;

create function public.kas_asset_opening(target uuid, asset uuid, through_year integer, accum numeric)
returns void language sql set search_path='' as $$ select kas_private.set_asset_opening(target,asset,through_year,accum) $$;

revoke all on function kas_private.asset_plan(numeric,numeric,integer,text,date,integer,numeric), kas_private.asset_plan(public.fixed_assets),
  kas_private.set_asset_opening(uuid,uuid,integer,numeric),
  public.kas_asset_schedule(uuid,uuid), public.kas_asset_opening(uuid,uuid,integer,numeric) from public, anon, authenticated;
grant execute on function kas_private.asset_plan(numeric,numeric,integer,text,date,integer,numeric), kas_private.asset_plan(public.fixed_assets),
  kas_private.set_asset_opening(uuid,uuid,integer,numeric),
  public.kas_asset_schedule(uuid,uuid), public.kas_asset_opening(uuid,uuid,integer,numeric) to authenticated;

-- 2. Aset dari jurnal ----------------------------------------------------------------------------
alter table public.fixed_assets
  add column source_entry uuid,
  add column source_line integer,
  add constraint fixed_assets_source_check check ((source_entry is null) = (source_line is null)),
  add constraint fixed_assets_source_unique unique (company_id, source_entry, source_line),
  add constraint fixed_assets_source_fk foreign key (company_id, source_entry, source_line)
    references public.journal_lines(company_id, entry_id, line_no) on delete set null (source_entry, source_line);
create table public.fixed_asset_skips (
  company_id uuid not null,
  entry_id uuid not null,
  line_no integer not null,
  primary key (company_id, entry_id, line_no),
  foreign key (company_id, entry_id, line_no) references public.journal_lines(company_id, entry_id, line_no) on delete cascade
);
alter table public.fixed_asset_skips enable row level security;
revoke all on public.fixed_asset_skips from public, anon, authenticated;
grant select on public.fixed_asset_skips to authenticated;
create policy tenant_read on public.fixed_asset_skips for select to authenticated using (kas_private.can_company(company_id,'read'));

-- Usulan aset baru. Jurnal umum: satu baris debit akun aset tetap = satu usulan.
-- Jurnal saldo awal: nominal usulan = saldo awal akun dikurangi harga perolehan aset yang sudah terdaftar di akun itu
-- dan dibeli sebelum tanggal saldo awal (misalnya aset dari naskah materi), sehingga yang sudah lengkap tidak diusulkan lagi.
create function public.kas_asset_candidates(target uuid)
returns table(entry_id uuid, line_no integer, entry_date date, memo text, kind text, account_code text, account_name text, amount text)
language sql stable set search_path='' as $$
 select x.entry_id, x.line_no, x.entry_date, x.memo, x.kind, x.account_code, x.account_name, x.amount::numeric(20,2)::text
 from (
   select l.entry_id, l.line_no, j.entry_date, j.memo, j.kind, l.account_code, c.name account_name,
     case when j.kind = 'opening' then l.debit - coalesce((select sum(a.cost) from public.fixed_assets a
         where a.company_id=l.company_id and a.asset_account=l.account_code and a.acquired_on < j.entry_date
           and (a.source_entry is null or a.source_entry=l.entry_id)),0)
       else l.debit end amount
   from public.journal_lines l
   join public.journal_entries j on j.company_id=l.company_id and j.id=l.entry_id
   join public.chart_of_accounts c on c.company_id=l.company_id and c.code=l.account_code
   where l.company_id=target and l.debit > 0 and j.kind in ('general','opening')
     and c.code like '1-2%' and c.normal_balance='debit' and not c.is_header
     and not exists (select 1 from public.journal_entries r where r.company_id=j.company_id and r.reverses=j.id)
     and not exists (select 1 from public.fixed_asset_skips k where k.company_id=l.company_id and k.entry_id=l.entry_id and k.line_no=l.line_no)
     and (j.kind = 'opening' or not exists (select 1 from public.fixed_assets a where a.company_id=l.company_id
          and ((a.source_entry=l.entry_id and a.source_line=l.line_no)
               -- aset yang didaftarkan sebelum fitur ini (akun, tanggal dan harga sama) tidak diusulkan lagi
               or (a.source_entry is null and a.asset_account=l.account_code and a.acquired_on=j.entry_date and a.cost=l.debit))))
 ) x
 where x.amount > 0
 order by x.entry_date, x.entry_id, x.line_no
$$;

-- Akumulasi awal dari jurnal saldo awal untuk aset yang dibeli sebelum tanggal saldo awal.
-- Bila aset itu satu-satunya di akun akumulasinya, dipakai saldo awal akun akumulasi; bila berbagi akun, dipakai jadwal.
create function kas_private.opening_from_books(target uuid, asset uuid)
returns text language plpgsql security definer set search_path='' as $$
declare a public.fixed_assets%rowtype; start date; ledger numeric; peers integer; through integer;
begin
 if not kas_private.can_company(target,'post') then raise exception 'not_allowed'; end if;
 select * into a from public.fixed_assets where id=asset and company_id=target;
 if not found then raise exception 'invalid_input'; end if;
 select min(j.entry_date) into start from public.journal_entries j where j.company_id=target and j.kind='opening';
 if start is null then raise exception 'no_opening'; end if;
 if a.acquired_on >= start then raise exception 'acquired_after_opening'; end if;
 through := extract(year from start - 1)::integer;
 select coalesce(sum(l.credit - l.debit),0) into ledger from public.journal_lines l
   join public.journal_entries j on j.company_id=l.company_id and j.id=l.entry_id
   where l.company_id=target and j.kind='opening' and l.account_code=a.accum_account;
 select count(*) into peers from public.fixed_assets f where f.company_id=target and f.accum_account=a.accum_account and f.acquired_on < start;
 if peers = 1 and ledger >= 0 and ledger <= a.cost - a.residual then
   perform kas_private.set_asset_opening(target, asset, through, ledger);
   return 'ledger';
 end if;
 perform kas_private.set_asset_opening(target, asset, through, null);
 return 'schedule';
end $$;

create function public.kas_asset_opening_from_books(target uuid, asset uuid)
returns text language sql set search_path='' as $$ select kas_private.opening_from_books(target,asset) $$;

create function kas_private.link_asset(target uuid, asset uuid, entry uuid, line integer)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not kas_private.can_company(target,'post') then raise exception 'not_allowed'; end if;
 if not exists (select 1 from public.journal_lines l join public.fixed_assets a on a.company_id=l.company_id and a.asset_account=l.account_code
                where l.company_id=target and l.entry_id=entry and l.line_no=line and l.debit > 0 and a.id=asset) then
   raise exception 'invalid_input';
 end if;
 update public.fixed_assets set source_entry=entry, source_line=line where id=asset and company_id=target;
 -- Aset dari jurnal saldo awal: akumulasinya langsung diambil dari saldo awal.
 if exists (select 1 from public.journal_entries j where j.company_id=target and j.id=entry and j.kind='opening')
    and not exists (select 1 from public.fixed_asset_postings where asset_id=asset) then
   begin perform kas_private.opening_from_books(target, asset);
   exception when raise_exception then null; end;
 end if;
end $$;

create function kas_private.skip_asset_line(target uuid, entry uuid, line integer, skip boolean)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not kas_private.can_company(target,'post') then raise exception 'not_allowed'; end if;
 if skip then
   if not exists (select 1 from public.journal_lines where company_id=target and entry_id=entry and line_no=line) then raise exception 'invalid_input'; end if;
   insert into public.fixed_asset_skips values (target, entry, line) on conflict do nothing;
 else
   delete from public.fixed_asset_skips where company_id=target and entry_id=entry and line_no=line;
 end if;
end $$;

create function public.kas_asset_link(target uuid, asset uuid, entry uuid, line integer)
returns void language sql set search_path='' as $$ select kas_private.link_asset(target,asset,entry,line) $$;
create function public.kas_asset_skip(target uuid, entry uuid, line integer, skip boolean)
returns void language sql set search_path='' as $$ select kas_private.skip_asset_line(target,entry,line,skip) $$;

revoke all on function public.kas_asset_candidates(uuid), kas_private.opening_from_books(uuid,uuid), public.kas_asset_opening_from_books(uuid,uuid), kas_private.link_asset(uuid,uuid,uuid,integer),
  kas_private.skip_asset_line(uuid,uuid,integer,boolean), public.kas_asset_link(uuid,uuid,uuid,integer),
  public.kas_asset_skip(uuid,uuid,integer,boolean) from public, anon, authenticated;
grant execute on function public.kas_asset_candidates(uuid), kas_private.opening_from_books(uuid,uuid), public.kas_asset_opening_from_books(uuid,uuid), kas_private.link_asset(uuid,uuid,uuid,integer),
  kas_private.skip_asset_line(uuid,uuid,integer,boolean), public.kas_asset_link(uuid,uuid,uuid,integer),
  public.kas_asset_skip(uuid,uuid,integer,boolean) to authenticated;
