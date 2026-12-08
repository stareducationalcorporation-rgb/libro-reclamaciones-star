-- Mueve el esquema inicial (tablas vacías) al esquema legacy, sin borrar nada.
create schema if not exists legacy;
revoke all on schema legacy from anon, authenticated, public;
alter table public.reclamaciones set schema legacy;
alter table public.correlativos set schema legacy;
alter function public.siguiente_correlativo(integer) set schema legacy;
