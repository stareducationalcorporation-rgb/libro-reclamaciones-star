-- =====================================================================
-- LIBRO DE RECLAMACIONES VIRTUAL — COLEGIO STAR
-- Esquema relacional (Supabase / PostgreSQL)
-- Base legal: Ley 29571, D.S. 011-2011-PCM (Anexo I) y modificatorias.
--
-- Modelo:
--   proveedor (1 fila)                     datos legales del colegio
--   sedes ─────────────┐
--   tipos_documento ─┐ │
--   personas ◄───────┘ │   reclamante y padre/madre/apoderado
--      ▲   ▲           │
--      │   └───────────┤
--   reclamaciones ◄────┘   hoja de reclamación (núcleo)
--      │ ├─► estados_reclamacion / categorias / areas_responsables
--      │ ├── respuestas            (1:1) observaciones y acciones del proveedor
--      │ ├── historial_estados     (1:N) auditoría de cambios de estado
--      │ └── notificaciones        (1:N) correos enviados
--   correlativos (por año)  ·  feriados (para días hábiles)
--
-- Seguridad: RLS activo en todas las tablas sin políticas para anon/authenticated.
-- Solo el servidor (service_role) lee y escribe.
-- =====================================================================


-- ---------------------------------------------------------------------
-- CATÁLOGOS
-- ---------------------------------------------------------------------
create table public.proveedor (
  id               smallint primary key default 1 check (id = 1),
  razon_social     text not null,
  nombre_comercial text not null,
  ruc              char(11) not null check (ruc ~ '^\d{11}$'),
  direccion        text not null,
  correo_reclamos  text not null,
  prefijo_codigo   text not null default 'LR-STAR',
  plazo_dias_habiles smallint not null default 15 check (plazo_dias_habiles > 0),
  updated_at       timestamptz not null default now()
);
comment on table public.proveedor is 'Datos legales del proveedor que se imprimen en cada hoja (una sola fila).';

create table public.sedes (
  id         smallint generated always as identity primary key,
  nombre     text not null unique,
  direccion  text,
  activa     boolean not null default true,
  orden      smallint not null default 0,
  created_at timestamptz not null default now()
);
comment on table public.sedes is 'Sedes del colegio donde se origina la reclamación.';

create table public.tipos_documento (
  codigo     text primary key,
  nombre     text not null unique,
  patron     text not null,          -- expresión regular de validación
  orden      smallint not null default 0
);
comment on table public.tipos_documento is 'Tipos de documento de identidad admitidos.';

create table public.estados_reclamacion (
  codigo     text primary key,
  nombre     text not null unique,
  es_final   boolean not null default false,
  orden      smallint not null
);
comment on table public.estados_reclamacion is 'Ciclo de vida de una hoja: pendiente → en_revision → respondido → cerrado.';

create table public.categorias (
  id         smallint generated always as identity primary key,
  nombre     text not null unique,
  activa     boolean not null default true
);
comment on table public.categorias is 'Clasificación interna del motivo (la asigna el colegio, no el reclamante).';

create table public.areas_responsables (
  id         smallint generated always as identity primary key,
  nombre     text not null unique,
  correo     text,
  activa     boolean not null default true
);
comment on table public.areas_responsables is 'Área del colegio encargada de atender la hoja.';

create table public.feriados (
  fecha       date primary key,
  descripcion text not null
);
comment on table public.feriados is 'Feriados nacionales; se excluyen del cómputo de días hábiles.';

-- ---------------------------------------------------------------------
-- PERSONAS (reclamantes y apoderados)
-- ---------------------------------------------------------------------
create table public.personas (
  id             uuid primary key default gen_random_uuid(),
  tipo_documento text not null references public.tipos_documento(codigo),
  num_documento  text not null,
  nombres        text not null,
  apellidos      text,
  telefono       text check (telefono is null or telefono ~ '^\d{6,12}$'),
  email          text check (email is null or email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  domicilio      text,
  departamento   text,
  provincia      text,
  distrito       text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (tipo_documento, num_documento)
);
comment on table public.personas is 'Personas identificadas por documento. Un reclamante recurrente se vincula a todas sus hojas.';

-- ---------------------------------------------------------------------
-- CORRELATIVOS
-- ---------------------------------------------------------------------
create table public.correlativos (
  anio    smallint primary key check (anio between 2000 and 2100),
  ultimo  integer not null default 0 check (ultimo >= 0)
);
comment on table public.correlativos is 'Último número de hoja emitido por año (numeración correlativa exigida por Indecopi).';

-- ---------------------------------------------------------------------
-- RECLAMACIONES (hoja de reclamación)
-- ---------------------------------------------------------------------
create table public.reclamaciones (
  id                uuid primary key default gen_random_uuid(),
  anio              smallint not null,
  numero            integer  not null check (numero > 0),
  correlativo       text not null unique,          -- 000001-2026
  codigo            text not null unique,          -- LR-STAR-2026-000001
  fecha_registro    timestamptz not null default now(),
  fecha_limite      date not null,                 -- 15 días hábiles
  sede_id           smallint not null references public.sedes(id),
  reclamante_id     uuid not null references public.personas(id),
  es_menor          boolean not null default false,
  apoderado_id      uuid references public.personas(id),
  -- Identificación del bien contratado
  tipo_bien         text not null default 'Servicio' check (tipo_bien in ('Servicio','Producto')),
  monto_reclamado   numeric(12,2) check (monto_reclamado is null or monto_reclamado >= 0),
  descripcion_bien  text not null check (char_length(descripcion_bien) <= 500),
  -- Detalle
  tipo              text not null check (tipo in ('Reclamo','Queja')),
  detalle           text not null check (char_length(detalle) <= 2500),
  pedido            text not null check (char_length(pedido) <= 1500),
  medio_respuesta   text not null default 'Correo electrónico',
  -- Gestión interna
  estado            text not null default 'pendiente' references public.estados_reclamacion(codigo),
  categoria_id      smallint references public.categorias(id),
  area_id           smallint references public.areas_responsables(id),
  -- Consentimiento y trazabilidad
  acepta_datos      boolean not null check (acepta_datos),
  ip_origen         inet,
  user_agent        text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (anio, numero),
  foreign key (anio) references public.correlativos(anio),
  check (not es_menor or apoderado_id is not null),
  check (apoderado_id is null or apoderado_id <> reclamante_id)
);
comment on table public.reclamaciones is 'Hoja de reclamación (Anexo I del D.S. 011-2011-PCM).';

create index reclamaciones_sede_idx       on public.reclamaciones (sede_id);
create index reclamaciones_reclamante_idx on public.reclamaciones (reclamante_id);
create index reclamaciones_apoderado_idx  on public.reclamaciones (apoderado_id);
create index reclamaciones_estado_idx     on public.reclamaciones (estado, fecha_limite);
create index reclamaciones_categoria_idx  on public.reclamaciones (categoria_id);
create index reclamaciones_area_idx       on public.reclamaciones (area_id);
create index reclamaciones_fecha_idx      on public.reclamaciones (fecha_registro desc);

-- ---------------------------------------------------------------------
-- RESPUESTAS (observaciones y acciones adoptadas por el proveedor)
-- ---------------------------------------------------------------------
create table public.respuestas (
  id               uuid primary key default gen_random_uuid(),
  reclamacion_id   uuid not null unique references public.reclamaciones(id) on delete cascade,
  observaciones    text not null check (char_length(observaciones) <= 5000),
  respondido_por   text not null,
  fecha_respuesta  timestamptz not null default now(),
  en_plazo         boolean not null,
  created_at       timestamptz not null default now()
);
comment on table public.respuestas is 'Respuesta formal comunicada al reclamante (sección 4 de la hoja).';

-- ---------------------------------------------------------------------
-- HISTORIAL DE ESTADOS (auditoría)
-- ---------------------------------------------------------------------
create table public.historial_estados (
  id               bigint generated always as identity primary key,
  reclamacion_id   uuid not null references public.reclamaciones(id) on delete cascade,
  estado_anterior  text references public.estados_reclamacion(codigo),
  estado_nuevo     text not null references public.estados_reclamacion(codigo),
  comentario       text,
  usuario          text not null default 'sistema',
  created_at       timestamptz not null default now()
);
create index historial_reclamacion_idx on public.historial_estados (reclamacion_id, created_at);
comment on table public.historial_estados is 'Cada cambio de estado de una hoja, con usuario y fecha.';

-- ---------------------------------------------------------------------
-- NOTIFICACIONES (correos)
-- ---------------------------------------------------------------------
create table public.notificaciones (
  id               bigint generated always as identity primary key,
  reclamacion_id   uuid not null references public.reclamaciones(id) on delete cascade,
  tipo             text not null check (tipo in ('aviso_colegio','copia_reclamante','respuesta')),
  destinatario     text not null,
  asunto           text not null,
  estado           text not null check (estado in ('enviado','error')),
  proveedor_msg_id text,
  error            text,
  created_at       timestamptz not null default now()
);
create index notificaciones_reclamacion_idx on public.notificaciones (reclamacion_id);
comment on table public.notificaciones is 'Registro de cada correo enviado (o fallido) por hoja.';

-- ---------------------------------------------------------------------
-- updated_at automático
-- ---------------------------------------------------------------------
create or replace function public.tg_set_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;

create trigger personas_updated      before update on public.personas      for each row execute function public.tg_set_updated_at();
create trigger reclamaciones_updated before update on public.reclamaciones for each row execute function public.tg_set_updated_at();
create trigger proveedor_updated     before update on public.proveedor     for each row execute function public.tg_set_updated_at();

-- Historial automático cuando cambia el estado
create or replace function public.tg_historial_estado() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    insert into public.historial_estados (reclamacion_id, estado_anterior, estado_nuevo, comentario)
    values (new.id, null, new.estado, 'Hoja registrada');
  elsif new.estado is distinct from old.estado then
    insert into public.historial_estados (reclamacion_id, estado_anterior, estado_nuevo, usuario, comentario)
    values (new.id, old.estado, new.estado,
            coalesce(nullif(current_setting('app.usuario', true), ''), 'sistema'),
            nullif(current_setting('app.comentario', true), ''));
  end if;
  return new;
end $$;

create trigger reclamaciones_historial
  after insert or update of estado on public.reclamaciones
  for each row execute function public.tg_historial_estado();

-- ---------------------------------------------------------------------
-- DÍAS HÁBILES
-- ---------------------------------------------------------------------
create or replace function public.sumar_dias_habiles(p_desde date, p_dias integer) returns date
language plpgsql stable set search_path = '' as $$
declare f date := p_desde; c integer := 0;
begin
  while c < p_dias loop
    f := f + 1;
    if extract(isodow from f) < 6 and not exists (select 1 from public.feriados where fecha = f) then
      c := c + 1;
    end if;
  end loop;
  return f;
end $$;

create or replace function public.dias_habiles_entre(p_desde date, p_hasta date) returns integer
language sql stable set search_path = '' as $$
  -- días hábiles desde p_desde (excl.) hasta p_hasta (incl.); negativo si p_hasta < p_desde
  select case when p_hasta >= p_desde then
    (select count(*)::int from generate_series(p_desde + 1, p_hasta, interval '1 day') g(d)
      where extract(isodow from g.d) < 6 and not exists (select 1 from public.feriados f where f.fecha = g.d::date))
  else
    -(select count(*)::int from generate_series(p_hasta + 1, p_desde, interval '1 day') g(d)
      where extract(isodow from g.d) < 6 and not exists (select 1 from public.feriados f where f.fecha = g.d::date))
  end
$$;

-- ---------------------------------------------------------------------
-- REGISTRO TRANSACCIONAL DE UNA HOJA
-- ---------------------------------------------------------------------
create or replace function public.registrar_reclamacion(p jsonb)
returns table (id uuid, correlativo text, codigo text, fecha_registro timestamptz, fecha_limite date)
language plpgsql set search_path = '' as $$
#variable_conflict use_column
declare
  v_ahora   timestamptz := now();
  v_hoy     date := (v_ahora at time zone 'America/Lima')::date;
  v_anio    smallint := extract(year from v_hoy)::smallint;
  v_num     integer;
  v_prov    public.proveedor;
  v_sede    smallint;
  v_rec     uuid;
  v_apo     uuid;
  v_id      uuid;
  v_corr    text;
  v_cod     text;
  v_lim     date;
  v_patron  text;
begin
  select * into v_prov from public.proveedor where public.proveedor.id = 1;
  if not found then raise exception 'Proveedor no configurado'; end if;

  select s.id into v_sede from public.sedes s where s.nombre = p->>'sede' and s.activa;
  if v_sede is null then raise exception 'Sede no válida' using errcode = '22023'; end if;

  select t.patron into v_patron from public.tipos_documento t where t.codigo = p->>'tipo_documento';
  if v_patron is null then raise exception 'Tipo de documento no válido' using errcode = '22023'; end if;
  if (p->>'num_documento') !~ v_patron then raise exception 'Número de documento no válido' using errcode = '22023'; end if;

  -- Reclamante (se actualizan sus datos de contacto con los más recientes)
  insert into public.personas as pe (tipo_documento, num_documento, nombres, apellidos, telefono, email,
                                     domicilio, departamento, provincia, distrito)
  values (p->>'tipo_documento', p->>'num_documento', p->>'nombres', p->>'apellidos', p->>'telefono',
          lower(p->>'email'), p->>'domicilio', p->>'departamento', p->>'provincia', p->>'distrito')
  on conflict (tipo_documento, num_documento) do update set
    nombres = excluded.nombres, apellidos = excluded.apellidos, telefono = excluded.telefono,
    email = excluded.email, domicilio = excluded.domicilio, departamento = excluded.departamento,
    provincia = excluded.provincia, distrito = excluded.distrito
  returning pe.id into v_rec;

  -- Padre, madre o apoderado (si es menor)
  if coalesce((p->>'es_menor')::boolean, false) then
    if coalesce(p->>'apoderado_num_documento','') = '' or coalesce(p->>'apoderado_nombre','') = '' then
      raise exception 'Faltan datos del padre, madre o apoderado' using errcode = '22023';
    end if;
    insert into public.personas as pe (tipo_documento, num_documento, nombres)
    values (coalesce(nullif(p->>'apoderado_tipo_documento',''), 'DNI'), p->>'apoderado_num_documento', p->>'apoderado_nombre')
    on conflict (tipo_documento, num_documento) do update set nombres = excluded.nombres
    returning pe.id into v_apo;
  end if;

  -- Correlativo (bloqueo de fila: sin duplicados aunque lleguen hojas simultáneas)
  insert into public.correlativos (anio, ultimo) values (v_anio, 1)
  on conflict (anio) do update set ultimo = public.correlativos.ultimo + 1
  returning ultimo into v_num;

  v_corr := lpad(v_num::text, 6, '0') || '-' || v_anio;
  v_cod  := v_prov.prefijo_codigo || '-' || v_anio || '-' || lpad(v_num::text, 6, '0');
  v_lim  := public.sumar_dias_habiles(v_hoy, v_prov.plazo_dias_habiles);

  insert into public.reclamaciones as r (
    anio, numero, correlativo, codigo, fecha_registro, fecha_limite, sede_id, reclamante_id, es_menor,
    apoderado_id, tipo_bien, monto_reclamado, descripcion_bien, tipo, detalle, pedido, medio_respuesta,
    acepta_datos, ip_origen, user_agent)
  values (
    v_anio, v_num, v_corr, v_cod, v_ahora, v_lim, v_sede, v_rec, v_apo is not null,
    v_apo, coalesce(nullif(p->>'tipo_bien',''), 'Servicio'), nullif(p->>'monto_reclamado','')::numeric,
    p->>'descripcion_bien', p->>'tipo', p->>'detalle', p->>'pedido',
    coalesce(nullif(p->>'medio_respuesta',''), 'Correo electrónico'),
    coalesce((p->>'acepta_datos')::boolean, false), nullif(p->>'ip','')::inet, left(p->>'user_agent', 300))
  returning r.id into v_id;

  return query select v_id, v_corr, v_cod, v_ahora, v_lim;
end $$;
comment on function public.registrar_reclamacion(jsonb) is 'Registra una hoja completa en una sola transacción y devuelve su numeración.';

-- ---------------------------------------------------------------------
-- GESTIÓN DESDE EL DASHBOARD
-- ---------------------------------------------------------------------
create or replace function public.actualizar_gestion(
  p_id uuid, p_estado text, p_categoria smallint, p_area smallint, p_usuario text, p_comentario text default null)
returns void language plpgsql set search_path = '' as $$
begin
  perform set_config('app.usuario', coalesce(p_usuario, 'sistema'), true);
  perform set_config('app.comentario', coalesce(p_comentario, ''), true);
  update public.reclamaciones
     set estado = coalesce(p_estado, estado), categoria_id = p_categoria, area_id = p_area
   where id = p_id;
  if not found then raise exception 'Hoja no encontrada'; end if;
end $$;

create or replace function public.registrar_respuesta(p_id uuid, p_observaciones text, p_usuario text)
returns table (fecha_respuesta timestamptz, en_plazo boolean)
language plpgsql set search_path = '' as $$
#variable_conflict use_column
declare v_lim date; v_ahora timestamptz := now(); v_plazo boolean;
begin
  select r.fecha_limite into v_lim from public.reclamaciones r where r.id = p_id for update;
  if not found then raise exception 'Hoja no encontrada'; end if;
  v_plazo := (v_ahora at time zone 'America/Lima')::date <= v_lim;

  insert into public.respuestas (reclamacion_id, observaciones, respondido_por, fecha_respuesta, en_plazo)
  values (p_id, p_observaciones, p_usuario, v_ahora, v_plazo)
  on conflict (reclamacion_id) do update set
    observaciones = excluded.observaciones, respondido_por = excluded.respondido_por,
    fecha_respuesta = excluded.fecha_respuesta, en_plazo = excluded.en_plazo;

  perform set_config('app.usuario', p_usuario, true);
  perform set_config('app.comentario', 'Respuesta registrada', true);
  update public.reclamaciones set estado = 'respondido' where id = p_id and estado <> 'cerrado';
  return query select v_ahora, v_plazo;
end $$;

-- ---------------------------------------------------------------------
-- VISTAS PARA EL DASHBOARD
-- ---------------------------------------------------------------------
create or replace view public.v_reclamaciones with (security_invoker = true) as
select
  r.id, r.correlativo, r.codigo, r.anio, r.numero, r.fecha_registro,
  (r.fecha_registro at time zone 'America/Lima')::date as fecha,
  r.fecha_limite, r.tipo, r.estado, e.nombre as estado_nombre, e.es_final,
  s.id as sede_id, s.nombre as sede,
  c.id as categoria_id, c.nombre as categoria,
  a.id as area_id, a.nombre as area,
  pe.tipo_documento, pe.num_documento, pe.nombres, pe.apellidos,
  pe.nombres || coalesce(' ' || pe.apellidos, '') as reclamante,
  pe.telefono, pe.email, pe.domicilio, pe.departamento, pe.provincia, pe.distrito,
  r.es_menor, ap.nombres as apoderado, ap.tipo_documento as apoderado_tipo_documento, ap.num_documento as apoderado_num_documento,
  r.tipo_bien, r.monto_reclamado, r.descripcion_bien, r.detalle, r.pedido, r.medio_respuesta,
  rs.observaciones, rs.respondido_por, rs.fecha_respuesta, rs.en_plazo,
  public.dias_habiles_entre((now() at time zone 'America/Lima')::date, r.fecha_limite) as dias_habiles_restantes,
  case
    when rs.id is not null and rs.en_plazo then 'respondido_en_plazo'
    when rs.id is not null then 'respondido_fuera_plazo'
    when (now() at time zone 'America/Lima')::date > r.fecha_limite then 'vencido'
    when public.dias_habiles_entre((now() at time zone 'America/Lima')::date, r.fecha_limite) <= 3 then 'por_vencer'
    else 'en_plazo'
  end as semaforo,
  (select count(*) from public.reclamaciones r2 where r2.reclamante_id = r.reclamante_id) as hojas_del_reclamante
from public.reclamaciones r
join public.sedes s               on s.id = r.sede_id
join public.personas pe           on pe.id = r.reclamante_id
join public.estados_reclamacion e on e.codigo = r.estado
left join public.personas ap      on ap.id = r.apoderado_id
left join public.categorias c     on c.id = r.categoria_id
left join public.areas_responsables a on a.id = r.area_id
left join public.respuestas rs    on rs.reclamacion_id = r.id;
comment on view public.v_reclamaciones is 'Hoja completa con sede, reclamante, gestión, respuesta y semáforo de plazo.';

create or replace view public.v_resumen_sede with (security_invoker = true) as
select s.id as sede_id, s.nombre as sede,
  count(v.id)                                              as total,
  count(v.id) filter (where v.tipo = 'Reclamo')            as reclamos,
  count(v.id) filter (where v.tipo = 'Queja')              as quejas,
  count(v.id) filter (where v.fecha_respuesta is null)     as abiertas,
  count(v.id) filter (where v.semaforo = 'vencido')        as vencidas,
  count(v.id) filter (where v.semaforo = 'por_vencer')     as por_vencer,
  count(v.id) filter (where v.en_plazo)                    as respondidas_en_plazo,
  count(v.id) filter (where v.en_plazo = false)            as respondidas_fuera_plazo
from public.sedes s
left join public.v_reclamaciones v on v.sede_id = s.id
group by s.id, s.nombre, s.orden
order by s.orden;

create or replace view public.v_resumen_mensual with (security_invoker = true) as
select date_trunc('month', fecha)::date as mes, sede, tipo, count(*) as total
from public.v_reclamaciones
group by 1, 2, 3;

-- ---------------------------------------------------------------------
-- SEGURIDAD
-- ---------------------------------------------------------------------
alter table public.proveedor           enable row level security;
alter table public.sedes               enable row level security;
alter table public.tipos_documento     enable row level security;
alter table public.estados_reclamacion enable row level security;
alter table public.categorias          enable row level security;
alter table public.areas_responsables  enable row level security;
alter table public.feriados            enable row level security;
alter table public.personas            enable row level security;
alter table public.correlativos        enable row level security;
alter table public.reclamaciones       enable row level security;
alter table public.respuestas          enable row level security;
alter table public.historial_estados   enable row level security;
alter table public.notificaciones      enable row level security;

revoke all on all tables    in schema public from anon, authenticated;
revoke all on all functions in schema public from anon, authenticated, public;
grant execute on all functions in schema public to service_role;
grant all on all tables in schema public to service_role;

-- ---------------------------------------------------------------------
-- DATOS INICIALES
-- ---------------------------------------------------------------------
insert into public.proveedor (razon_social, nombre_comercial, ruc, direccion, correo_reclamos)
values ('RAZÓN SOCIAL DEL COLEGIO S.A.C.', 'Colegio Star', '20000000000',
        'San Juan de Lurigancho, Lima', 'librodereclamaciones@star.edu.pe');

insert into public.sedes (nombre, orden) values
  ('Próceres', 1), ('Ciruelos I', 2), ('Ciruelos II', 3), ('Campoy', 4);

insert into public.tipos_documento (codigo, nombre, patron, orden) values
  ('DNI', 'DNI', '^\d{8}$', 1),
  ('CE',  'Carné de extranjería', '^[A-Za-z0-9]{6,12}$', 2),
  ('PAS', 'Pasaporte', '^[A-Za-z0-9]{6,12}$', 3),
  ('RUC', 'RUC', '^\d{11}$', 4);

insert into public.estados_reclamacion (codigo, nombre, es_final, orden) values
  ('pendiente',   'Pendiente',   false, 1),
  ('en_revision', 'En revisión', false, 2),
  ('respondido',  'Respondido',  false, 3),
  ('cerrado',     'Cerrado',     true,  4);

insert into public.categorias (nombre) values
  ('Atención al público'), ('Académico'), ('Pensiones y pagos'), ('Matrícula y admisión'),
  ('Infraestructura y mantenimiento'), ('Convivencia y disciplina'), ('Comunicación con la familia'), ('Otros');

insert into public.areas_responsables (nombre) values
  ('Dirección'), ('Administración'), ('Secretaría'), ('Coordinación académica'),
  ('Psicología y tutoría'), ('Mantenimiento');

insert into public.feriados (fecha, descripcion) values
  ('2026-12-08','Inmaculada Concepción'), ('2026-12-09','Batalla de Ayacucho'), ('2026-12-25','Navidad'),
  ('2027-01-01','Año Nuevo'), ('2027-03-25','Jueves Santo'), ('2027-03-26','Viernes Santo'),
  ('2027-05-01','Día del Trabajo'), ('2027-06-07','Batalla de Arica y Día de la Bandera'),
  ('2027-06-29','San Pedro y San Pablo'), ('2027-07-23','Día de la Fuerza Aérea'),
  ('2027-07-28','Fiestas Patrias'), ('2027-07-29','Fiestas Patrias'), ('2027-08-06','Batalla de Junín'),
  ('2027-08-30','Santa Rosa de Lima'), ('2027-10-08','Combate de Angamos'), ('2027-11-01','Todos los Santos'),
  ('2027-12-08','Inmaculada Concepción'), ('2027-12-09','Batalla de Ayacucho'), ('2027-12-25','Navidad');
