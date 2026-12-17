-- KAS 041: soal laporan dengan "Hitung total otomatis".
-- Guru memilih per soal (report.auto_totals). Bila aktif, total turunan (laba bersih dari baris, modal akhir di perubahan modal,
-- total aset/kewajiban/kewajiban+modal di neraca) dihitung KAS di layar murid dan TIDAK dinilai; yang dinilai hanya baris akun
-- dan isian yang bukan hasil penjumlahan (modal awal, laba bersih, prive di perubahan modal; modal akhir di neraca).
-- Total turunan tetap dikirim di kunci dalam "derived" agar bisa ditampilkan.

create or replace function kas_private.clean_report(x jsonb) returns jsonb
language plpgsql immutable set search_path='' as $$
declare kind_name text; source_name text; from_date date; to_date date; auto boolean;
begin
 if x is null or jsonb_typeof(x) <> 'object' then return null; end if;
 kind_name := x->>'type'; source_name := x->>'source';
 auto := coalesce(x->'auto_totals' = 'true'::jsonb, false);
 if kind_name is null or kind_name not in ('worksheet','income','equity','balance') then return null; end if;
 if source_name = 'student' then
   if coalesce(x->>'from','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or coalesce(x->>'to','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then return null; end if;
   from_date := (x->>'from')::date; to_date := (x->>'to')::date;
   if from_date > to_date then return null; end if;
   return jsonb_build_object('type', kind_name, 'source', 'student', 'from', from_date::text, 'to', to_date::text,
     'show_trial', coalesce(x->'show_trial' <> 'false'::jsonb, true), 'auto_totals', auto);
 elsif source_name = 'key' then
   if not kas_private.valid_lines(x->'trial') then return null; end if;
   return jsonb_build_object('type', kind_name, 'source', 'key', 'auto_totals', auto, 'trial',
     (select jsonb_agg(jsonb_build_object('account_code', btrim(l->>'account_code'), 'debit', l->>'debit', 'credit', l->>'credit'))
      from jsonb_array_elements(x->'trial') l));
 end if;
 return null;
end $$;

alter function kas_private.report_expected(jsonb, uuid, jsonb) rename to report_expected_all;

-- Kunci yang dinilai: total turunan dipindah ke "derived" bila soal memakai total otomatis.
create function kas_private.report_expected(spec jsonb, company uuid, extra jsonb) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare full_key jsonb; derived text[];
begin
 full_key := kas_private.report_expected_all(spec, company, extra);
 if full_key is null or coalesce(spec->'auto_totals' = 'true'::jsonb, false) is not true then return full_key; end if;
 derived := case spec->>'type'
   when 'equity' then array['ending']
   when 'balance' then array['total_assets','total_liabilities','total_liabilities_equity']
   else array['net_income'] end;
 return jsonb_set(full_key, '{totals}', (full_key->'totals') - derived)
   || jsonb_build_object('derived', (select coalesce(jsonb_object_agg(key, value), '{}'::jsonb)
        from jsonb_each(full_key->'totals') where key = any(derived)));
end $$;

revoke all on function kas_private.report_expected(jsonb,uuid,jsonb), kas_private.report_expected_all(jsonb,uuid,jsonb)
  from public, anon, authenticated;
