-- «Чужие чаты» (раздел /chaty): сотрудник пишет, что в WhatsApp-приложении ему приходит чат клиента,
-- которого он не ведёт. Разбор (Битрикс + Wazzup) заполняет sees / diagnosis / plan / done / answer
-- и ставит статус — в том числе напрямую сервисным ключом, мимо приложения.
create table if not exists public.chat_complaints (
  id          bigserial primary key,
  created_at  timestamptz not null default now(),
  author_id   uuid references public.profiles(id) on delete set null,
  author_name text not null,
  phone       text not null check (phone ~ '^7[0-9]{10}$'),  -- 11 цифр: 77081234567
  phone_raw   text,
  chat_name   text,
  reason      text not null check (reason in (
                'Клиент не мой', 'Чат должен быть у ментора', 'Старый или отчисленный ученик', 'Дубль чата', 'Другое')),
  should_own  text,
  comment     text,
  status      text not null default 'new' check (status in ('new', 'queued', 'fixed', 'rejected')),
  queued_at   timestamptz,
  sees        text,
  diagnosis   text,
  plan        text,
  done        text,
  answer      text,
  resolved_at timestamptz,
  resolved_by text
);
create index if not exists chat_complaints_status_idx on public.chat_complaints (status, created_at desc);
create index if not exists chat_complaints_author_idx on public.chat_complaints (author_id, created_at desc);

-- Приложение ходит сервисным ключом и проверяет права в коде; RLS — второй рубеж
alter table public.chat_complaints enable row level security;
drop policy if exists "chat_complaints_select" on public.chat_complaints;
create policy "chat_complaints_select" on public.chat_complaints
  for select using (author_id = auth.uid() or is_admin(auth.uid()));

-- Время очереди и закрытия ставится само, кто бы ни менял статус
create or replace function public.chat_complaints_stamp() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.status = 'queued' and new.queued_at is null then new.queued_at := now(); end if;
  if new.status in ('fixed', 'rejected') and new.resolved_at is null then new.resolved_at := now(); end if;
  if new.status in ('new', 'queued') then new.resolved_at := null; end if;
  return new;
end $$;
drop trigger if exists chat_complaints_stamp on public.chat_complaints;
create trigger chat_complaints_stamp before update of status on public.chat_complaints
  for each row execute function public.chat_complaints_stamp();

-- Уведомление автору при закрытии. Триггер, а не код приложения: разбор закрывает заявки и мимо него.
-- Только на update — перенос старых, уже закрытых заявок вставкой уведомлений не шлёт.
create or replace function public.chat_complaints_notify() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.author_id is not null and new.status in ('fixed', 'rejected')
     and new.status is distinct from old.status then
    insert into notifications (user_id, type, data)
    values (new.author_id, 'chat_complaint_resolved',
            jsonb_build_object('complaint_id', new.id, 'status', new.status));
  end if;
  return new;
end $$;
drop trigger if exists chat_complaints_notify on public.chat_complaints;
create trigger chat_complaints_notify after update of status on public.chat_complaints
  for each row execute function public.chat_complaints_notify();

-- Новый тип уведомления — список держать в паре с NotificationType в lib/notifications.ts
alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check check (type in (
  'task_assigned', 'assignee_changed', 'creator_changed', 'status_changed', 'comment_added',
  'deadline_soon', 'deadline_overdue',
  'expense_submitted', 'expense_decided', 'expense_comment', 'expense_paid',
  'article_published', 'article_updated',
  'chat_complaint_resolved'
));
