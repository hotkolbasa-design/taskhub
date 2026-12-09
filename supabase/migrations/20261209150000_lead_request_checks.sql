-- Проверка «Новой заявки» по истории стадий Битрикса (CRM → Маркетинг, lib/crm/request-check.ts).
-- Одна строка на лид и месяц: засчитан ли его первый вход в «Новую заявку» этого месяца.
-- Проверяется один раз, чтобы не ходить в Битрикс заново при каждом пересчёте дашборда.
create table if not exists public.lead_request_checks (
  lead_id    bigint not null,
  month_key  text not null,               -- 'YYYY-MM'
  counted    boolean not null,
  reason     text not null,               -- ok | not_from_start | base_call | no_entry | no_lead
  detail     text,                        -- предыдущая стадия или ID старой карточки, по которой звонили
  entry_at   timestamptz,                 -- время первого входа в «Новую заявку» в месяце
  checked_at timestamptz not null default now(),
  primary key (lead_id, month_key)
);
-- Только сервер (service role): клиентских политик нет
alter table public.lead_request_checks enable row level security;
