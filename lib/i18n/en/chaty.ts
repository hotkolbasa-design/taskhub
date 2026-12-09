// «Чужие чаты» (/chaty): форма сотрудника, его заявки, список руководителя, уведомление в меню.
export const chaty: Record<string, string> = {
  // меню и уведомление
  'Чужие чаты': 'Misrouted chats',
  'Новых заявок: {n}': 'New requests: {n}',
  'Ответ по чужому чату': 'Reply on a misrouted chat',
  'Заявка №{id}: {s}': 'Request #{id}: {s}',
  'исправлено': 'fixed',
  'нужно уточнить': 'needs details',

  // статусы и причины
  'На разборе': 'In review',
  'Исправлено': 'Fixed',
  'Не наш случай': 'Not our case',
  'Отправлена': 'Sent',
  'Разбираем': 'Reviewing',
  'Нужно уточнить': 'Needs details',
  'Клиент не мой': 'Not my client',
  'Чат должен быть у ментора': 'Chat belongs to a mentor',
  'Старый или отчисленный ученик': 'Former or withdrawn student',
  'Дубль чата': 'Duplicate chat',
  'Другое': 'Other',

  // сотрудник
  'Если в WhatsApp-приложении приходит чат клиента, которого вы не ведёте, — напишите здесь. Разберём и уберём.':
    'If the WhatsApp app shows you a chat with a client you don’t handle, report it here. We’ll sort it out and remove it.',
  'Номер из чата · обязательно': 'Number from the chat · required',
  'Откройте чат в приложении — номер написан в шапке над перепиской': 'Open the chat in the app — the number is in the header above the messages',
  'Как подписан чат': 'Chat name',
  'Иванова Анна | Рег...': 'Anna Smith | Reg...',
  'Что не так': 'What’s wrong',
  'Кто должен вести этот чат · если знаете': 'Who should handle this chat · if you know',
  'Начните вводить имя': 'Start typing a name',
  'Что написать от себя': 'Your comment',
  'Например: клиент спрашивает про табель, это ученик другого ментора': 'For example: the client asks about grades, this is another mentor’s student',
  '+ Ещё один чат': '+ Another chat',
  'Мои заявки': 'My requests',
  '{n} шт. Статус меняется сам, писать в WhatsApp не нужно.': '{n} total. The status updates by itself, no need to write in WhatsApp.',
  'Ответ': 'Reply',
  'Закрыта {d}': 'Closed {d}',
  'Заявка закрыта.': 'Request closed.',
  'Разбираем в Битриксе и Wazzup. Как закончим — здесь появится ответ.': 'Reviewing in Bitrix and Wazzup. The reply will appear here when we’re done.',
  'Заявка принята. Ждёт разбора.': 'Request received. Waiting for review.',
  'Заявка отправлена': 'Request sent',
  'Отправлено заявок: {n}': 'Requests sent: {n}',

  // руководитель
  'Заявки сотрудников: чат приходит человеку, который этого клиента не ведёт': 'Employee requests: a chat reaches someone who doesn’t handle that client',
  'новых': 'new',
  'на разборе': 'in review',
  'не наш случай': 'not our case',
  'Отдать на разбор · {n}': 'Send for review · {n}',
  'Отдать на разбор': 'Send for review',
  'Кнопка ставит отмеченные заявки в очередь. Дальше разбор идёт сам: карточки Битрикса по номеру, кто ответственный, кто видит чат — и правка. В заявке появляется «что сделано», сотрудник видит ответ у себя.':
    'The button queues the checked requests. The review then runs by itself: Bitrix records by number, who is responsible, who sees the chat — and the fix. The request gets a “what was done” note, and the employee sees the reply on their side.',
  'Здесь пока пусто.': 'Nothing here yet.',
  'Чат видят': 'Chat visible to',
  'Почему приходит': 'Why it arrives',
  'Что сделаю': 'What I’ll do',
  'Что сделано': 'What was done',
  'Ответ сотруднику': 'Reply to employee',
  'вести должен: {who}': 'should handle: {who}',
  'Ещё не разбирали — нажмите «Отдать на разбор».': 'Not reviewed yet — press “Send for review”.',
  'В очереди: разбор ещё не начался.': 'Queued: the review hasn’t started yet.',
  'Закрыта без записи разбора.': 'Closed without a review note.',
  'Ответ сотруднику (увидит он)': 'Reply to the employee (they’ll see it)',

  // ошибки
  'Это может только администратор': 'Only an administrator can do this',
  'Выберите, что не так': 'Choose what’s wrong',
  'Укажите номер из шапки чата': 'Enter the number from the chat header',
  'Номер не похож на казахстанский — проверьте цифры': 'This doesn’t look like a Kazakhstan number — check the digits',
  'Этот номер уже есть выше': 'This number is already listed above',
  'Эта заявка уже у нас, статус: {s}': 'We already have this request, status: {s}',
  'Заявку уже закрыли — обновите страницу': 'The request is already closed — refresh the page',
  'Неизвестный статус': 'Unknown status',
}

export const chatyPlurals: Record<string, [string, string]> = {}
