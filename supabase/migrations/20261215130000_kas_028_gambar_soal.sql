-- KAS 028: gambar pada soal (foto nota / bukti transaksi).
-- Guru memotret nota; AI menyusunnya menjadi soal jurnal, dan gambar nota ikut tampil di soal murid.
-- Gambar disimpan di bucket privat soal-nota (folder per guru); semua pengguna yang login boleh membaca
-- (URL bertanda tangan), hanya guru/admin yang boleh mengunggah ke foldernya sendiri.

alter table public.assignment_items add column image_path text
  check (image_path is null or image_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}[.](jpg|png|webp)$');

-- Bagian storage dilewati bila skema storage tidak ada (database tes PGlite).
do $do$
begin
 if to_regclass('storage.buckets') is null then return; end if;
 insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
 values ('soal-nota', 'soal-nota', false, 3145728, array['image/jpeg','image/png','image/webp'])
 on conflict (id) do nothing;
 execute $p$create policy soal_nota_read on storage.objects for select to authenticated
   using (bucket_id = 'soal-nota')$p$;
 execute $p$create policy soal_nota_upload on storage.objects for insert to authenticated
   with check (bucket_id = 'soal-nota' and (storage.foldername(name))[1] = (select auth.uid())::text
               and ((select kas_private.is_educator()) or (select kas_private.is_admin())))$p$;
 execute $p$create policy soal_nota_delete on storage.objects for delete to authenticated
   using (bucket_id = 'soal-nota' and (storage.foldername(name))[1] = (select auth.uid())::text)$p$;
end $do$;

-- Simpan tugas: sama seperti kas_017, ditambah kolom image (path gambar di bucket soal-nota) per soal.
create or replace function kas_private.save_assignment(target uuid, classroom uuid, assignment_title text, body text,
  due timestamptz, final_check numeric, items jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare current_status text; current_class uuid; x jsonb; n integer; kind_name text; has_case boolean := false; element text; posting text; picture text;
begin
 if auth.uid() is null then raise exception 'not_allowed'; end if;
 if length(btrim(coalesce(assignment_title,''))) not between 1 and 160 or length(coalesce(body,'')) > 4000
    or final_check is null or final_check < 0 or final_check > 1000 then raise exception 'invalid_input'; end if;
 if items is null or jsonb_typeof(items) <> 'array' or jsonb_array_length(items) not between 1 and 100 then
   raise exception 'invalid_item';
 end if;
 if target is null then
   if not kas_private.can_class(classroom, true) then raise exception 'not_allowed'; end if;
   insert into public.assignments(class_id,title,instructions,due_at,final_points,created_by)
   values (classroom, btrim(assignment_title), coalesce(body,''), due, final_check, auth.uid()) returning id into target;
 else
   select class_id, status into current_class, current_status from public.assignments where id = target for update;
   if not found or not kas_private.can_class(current_class, true) then raise exception 'not_allowed'; end if;
   if current_status <> 'draft' then raise exception 'assignment_locked'; end if;
   update public.assignments set title = btrim(assignment_title), instructions = coalesce(body,''), due_at = due,
     final_points = final_check, updated_at = now() where id = target;
   delete from public.assignment_items where assignment_id = target;
 end if;
 for x, n in select value, ordinality from jsonb_array_elements(items) with ordinality loop
   kind_name := x->>'kind';
   element := nullif(btrim(coalesce(x->>'cp_element','')), '');
   posting := coalesce(nullif(x->>'entry_kind',''), 'general');
   picture := nullif(btrim(coalesce(x->>'image','')), '');
   if jsonb_typeof(x) <> 'object' or kind_name not in ('case','choice','short')
      or length(btrim(coalesce(x->>'prompt',''))) not between 1 and 2000
      or coalesce(x->>'points','') !~ '^[0-9]{1,4}([.][0-9]{1,2})?$' or (x->>'points')::numeric <= 0
      or (element is not null and not exists (select 1 from public.cp_elements where code = element))
      or posting not in ('general','adjusting')
      or (picture is not null and picture !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}[.](jpg|png|webp)$') then
     raise exception 'invalid_item' using detail = n::text;
   end if;
   if kind_name = 'case' then
     if coalesce(x->>'tx_date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        or not kas_private.valid_lines(x->'answer'->'lines') then raise exception 'invalid_item' using detail = n::text; end if;
     has_case := true;
     insert into public.assignment_items(assignment_id,item_no,kind,prompt,tx_date,options,points,cp_element,entry_kind)
     values (target, n, 'case', btrim(x->>'prompt'), (x->>'tx_date')::date, null, (x->>'points')::numeric, element, posting);
     insert into public.assignment_keys values (target, n, jsonb_build_object('lines', x->'answer'->'lines'));
   elsif kind_name = 'choice' then
     if not kas_private.valid_choice(x) then raise exception 'invalid_item' using detail = n::text; end if;
     insert into public.assignment_items(assignment_id,item_no,kind,prompt,tx_date,options,points,cp_element,multi)
     values (target, n, 'choice', btrim(x->>'prompt'), null, x->'options', (x->>'points')::numeric, element, x->'answer' ? 'choices');
     insert into public.assignment_keys values (target, n, case when x->'answer' ? 'choices'
       then jsonb_build_object('choices', (select jsonb_agg(distinct (c #>> '{}')::integer order by (c #>> '{}')::integer) from jsonb_array_elements(x->'answer'->'choices') c))
       else jsonb_build_object('choice', (x->'answer'->>'choice')::integer) end);
   else
     if jsonb_typeof(x->'answer'->'accepted') <> 'array' or jsonb_array_length(x->'answer'->'accepted') not between 1 and 10
        or exists (select 1 from jsonb_array_elements(x->'answer'->'accepted') o
                   where jsonb_typeof(o) <> 'string' or length(btrim(o #>> '{}')) not between 1 and 200) then
       raise exception 'invalid_item' using detail = n::text;
     end if;
     insert into public.assignment_items(assignment_id,item_no,kind,prompt,tx_date,options,points,cp_element)
     values (target, n, 'short', btrim(x->>'prompt'), null, null, (x->>'points')::numeric, element);
     insert into public.assignment_keys values (target, n, jsonb_build_object('accepted', x->'answer'->'accepted'));
   end if;
   if picture is not null then
     update public.assignment_items set image_path = picture where assignment_id = target and item_no = n;
   end if;
 end loop;
 if final_check > 0 and not has_case then raise exception 'invalid_input'; end if;
 return target;
end $$;
