-- KAS 018: perbaikan kertas kerja (worksheet) untuk periode yang tidak dimulai dari jurnal pertama.
-- Akun riil (aset, kewajiban, ekuitas) membawa saldo sebelum tanggal mulai (semua jenis jurnal);
-- akun nominal hanya mutasi periode. Saldo nominal periode lalu yang belum ditutup dipindahkan ke akun ekuitas
-- pertama bersaldo normal kredit (Modal/Ekuitas), sehingga neraca saldo tetap seimbang.
create or replace function public.kas_worksheet(target uuid, through_date date, from_date date default null)
returns table(code text, name text, name_en text, kind text, normal_balance text, unadjusted text, adj_debit text, adj_credit text)
language sql stable set search_path='' as $$
 with lines as (
   select l.account_code, a.kind, j.kind entry_kind, j.entry_date, l.debit, l.credit,
     (from_date is not null and j.entry_date < from_date) prior
   from public.journal_entries j join public.journal_lines l on (j.company_id,j.id)=(l.company_id,l.entry_id)
   join public.chart_of_accounts a on a.company_id=l.company_id and a.code=l.account_code
   where j.company_id=target and j.entry_date<=through_date
 ), carry_account as (
   select code from public.chart_of_accounts
   where company_id=target and kind='equity' and not is_header and coalesce(normal_balance,'credit')='credit'
   order by code limit 1
 ), unclosed as (
   select coalesce(sum(debit-credit),0) amount from lines
   where prior and kind not in ('asset','liability','equity')
 ), totals as (
   select account_code,
     sum(case when prior then (case when kind in ('asset','liability','equity') then debit-credit else 0 end)
              when entry_kind not in ('adjusting','closing') then debit-credit else 0 end) base,
     sum(case when not prior and entry_kind='adjusting' then debit else 0 end) ad,
     sum(case when not prior and entry_kind='adjusting' then credit else 0 end) ac
   from lines group by account_code
 )
 select a.code,a.name,a.name_en,a.kind,a.normal_balance,
   (coalesce(t.base,0) + case when a.code=(select code from carry_account) then (select amount from unclosed) else 0 end)::numeric(20,2)::text,
   coalesce(t.ad,0)::numeric(20,2)::text, coalesce(t.ac,0)::numeric(20,2)::text
 from public.chart_of_accounts a left join totals t on t.account_code=a.code
 where a.company_id=target and not a.is_header order by a.code
$$;
