-- KAS 015: Tahap 5 blueprint KAS Education — manufaktur dan perpajakan.
-- 1. Akun pajak (semua template): PPN Masukan, PPN Lebih Bayar, PPN Keluaran, Utang PPh 21, Utang PPh 23, Utang PPN.
--    Akun manufaktur: BOP Dibebankan (saldo normal kredit).
-- 2. Mutasi debit/kredit akun dalam satu periode (untuk SPT Masa PPN).
create or replace function kas_private.seed_extra(target uuid, account_template text) returns void
language sql set search_path='' as $$
 insert into public.chart_of_accounts(company_id,code,name,name_en,kind,is_header,normal_balance)
 select target,a.code,a.id_name,a.en_name,a.kind,false,a.nb from (values
   ('1-1110','Kas Kecil','Petty Cash','asset',null::text,'all'),
   ('5-1100','Pembelian','Purchases','cost_of_sales',null,'trading'),
   ('5-1200','Retur Pembelian','Purchase Returns','cost_of_sales','credit','trading'),
   ('5-1300','Potongan Pembelian','Purchase Discounts','cost_of_sales','credit','trading'),
   ('5-1400','Beban Angkut Pembelian','Freight In','cost_of_sales',null,'trading'),
   ('6-1700','Beban Angkut Penjualan','Freight Out','expense',null,'trading'),
   ('2-1400','Utang Bunga','Interest Payable','liability',null,'all'),
   ('2-2200','Utang Obligasi','Bonds Payable','liability',null,'all'),
   ('2-2210','Diskonto Obligasi','Discount on Bonds Payable','liability','debit','all'),
   ('2-2220','Premium Obligasi','Premium on Bonds Payable','liability',null,'all'),
   ('1-1800','PPN Masukan','VAT Input','asset',null,'all'),
   ('1-1900','PPN Lebih Bayar','VAT Overpaid','asset',null,'all'),
   ('2-1500','PPN Keluaran','VAT Output','liability',null,'all'),
   ('2-1600','Utang PPh Pasal 21','Income Tax Art. 21 Payable','liability',null,'all'),
   ('2-1700','Utang PPh Pasal 23','Income Tax Art. 23 Payable','liability',null,'all'),
   ('2-1800','Utang PPN','VAT Payable','liability',null,'all'),
   ('5-3900','BOP Dibebankan','Applied Factory Overhead','cost_of_sales','credit','manufacturing')
 ) as a(code,id_name,en_name,kind,nb,applies)
 where (a.applies = 'all' or a.applies = account_template)
   and not exists (select 1 from public.chart_of_accounts c where c.company_id=target and c.code=a.code)
$$;
select kas_private.seed_extra(id, template) from public.companies;

create function public.kas_account_movement(target uuid, account text, from_date date, through_date date)
returns table(debit text, credit text) language sql stable set search_path='' as $$
 select coalesce(sum(l.debit),0)::numeric(20,2)::text, coalesce(sum(l.credit),0)::numeric(20,2)::text
 from public.journal_lines l join public.journal_entries j on (j.company_id,j.id)=(l.company_id,l.entry_id)
 where l.company_id=target and l.account_code=account and j.entry_date between from_date and through_date
$$;
revoke all on function public.kas_account_movement(uuid,text,date,date) from public, anon, authenticated;
grant execute on function public.kas_account_movement(uuid,text,date,date) to authenticated;
