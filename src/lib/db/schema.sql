-- Деньги в тиынах (bigint), количество в тысячных долях (bigint).

CREATE TABLE parties (
  id            serial PRIMARY KEY,
  kind          text NOT NULL CHECK (kind IN ('LEGAL','INDIVIDUAL')),
  bin_iin       char(12) NOT NULL UNIQUE CHECK (bin_iin ~ '^[0-9]{12}$'),
  name          text NOT NULL CHECK (length(name) BETWEEN 2 AND 300),
  address       text NOT NULL DEFAULT '',
  phone         text NOT NULL DEFAULT '',
  email         text NOT NULL DEFAULT '',
  iik           text NOT NULL DEFAULT '',
  bik           text NOT NULL DEFAULT '',
  bank_name     text NOT NULL DEFAULT '',
  vat_payer     boolean NOT NULL DEFAULT false,
  signatory_name     text NOT NULL DEFAULT '',
  signatory_position text NOT NULL DEFAULT '',
  signatory_basis    text NOT NULL DEFAULT 'Устава',
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- Два отдельных реестра: заказчики и исполнители.
CREATE TABLE customers (
  party_id       int PRIMARY KEY REFERENCES parties(id),
  region         text NOT NULL DEFAULT '',
  budget_code    text NOT NULL DEFAULT '',
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE executors (
  party_id    int PRIMARY KEY REFERENCES parties(id),
  activities  text NOT NULL DEFAULT '',
  licenses    text NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id          serial PRIMARY KEY,
  iin         char(12) NOT NULL UNIQUE CHECK (iin ~ '^[0-9]{12}$'),
  full_name   text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE memberships (
  user_id   int NOT NULL REFERENCES users(id),
  party_id  int NOT NULL REFERENCES parties(id),
  role      text NOT NULL CHECK (role IN ('DIRECTOR','MANAGER','FOREMAN','ACCOUNTANT','ACCEPTOR','SUPERVISOR','SUPPORT')),
  active    boolean NOT NULL DEFAULT true,
  PRIMARY KEY (user_id, party_id)
);

CREATE TABLE sessions (
  token_hash  text PRIMARY KEY,
  user_id     int NOT NULL REFERENCES users(id),
  party_id    int NOT NULL REFERENCES parties(id),
  auth_method text NOT NULL CHECK (auth_method IN ('EDS','TEST')),
  expires_at  timestamptz NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Одноразовые строки для входа по ЭЦП (защита от повторного использования подписи).
CREATE TABLE auth_challenges (
  nonce       text PRIMARY KEY,
  expires_at  timestamptz NOT NULL
);

CREATE TABLE holidays (
  day   date PRIMARY KEY,
  name  text NOT NULL
);
CREATE TABLE calendar_years (
  year       int PRIMARY KEY,
  confirmed  boolean NOT NULL
);

CREATE TABLE lots (
  id              serial PRIMARY KEY,
  customer_id     int NOT NULL REFERENCES customers(party_id),
  title           text NOT NULL,
  description     text NOT NULL DEFAULT '',
  kind            text NOT NULL CHECK (kind IN ('SMR','WORKS','SERVICES')),
  method          text NOT NULL CHECK (method IN ('PRICE_REQUEST','TENDER','AUCTION','SINGLE_SOURCE')),
  place           text NOT NULL,
  amount          bigint NOT NULL CHECK (amount >= 0),
  advance_percent int NOT NULL DEFAULT 0 CHECK (advance_percent BETWEEN 0 AND 100),
  offers_deadline timestamptz NOT NULL,
  execution_deadline date NOT NULL,
  status          text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','PUBLISHED','AWARDED','CANCELLED')),
  winner_application_id int,
  protocol_number text NOT NULL DEFAULT '',
  protocol_date   date,
  award_reason    text NOT NULL DEFAULT '',
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE lot_positions (
  id       serial PRIMARY KEY,
  lot_id   int NOT NULL REFERENCES lots(id) ON DELETE CASCADE,
  name     text NOT NULL,
  unit     text NOT NULL,
  qty      bigint NOT NULL CHECK (qty > 0),
  price    bigint NOT NULL CHECK (price > 0)
);

CREATE TABLE applications (
  id           serial PRIMARY KEY,
  lot_id       int NOT NULL REFERENCES lots(id),
  executor_id  int NOT NULL REFERENCES executors(party_id),
  amount       bigint NOT NULL CHECK (amount > 0),
  comment      text NOT NULL DEFAULT '',
  status       text NOT NULL DEFAULT 'SUBMITTED' CHECK (status IN ('SUBMITTED','WITHDRAWN','WON','LOST')),
  submitted_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (lot_id, executor_id)
);

CREATE TABLE application_prices (
  application_id int NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  position_id    int NOT NULL REFERENCES lot_positions(id),
  price          bigint NOT NULL CHECK (price > 0),
  PRIMARY KEY (application_id, position_id)
);

CREATE TABLE contracts (
  id              serial PRIMARY KEY,
  number          text NOT NULL,
  contract_date   date NOT NULL,
  lot_id          int NOT NULL UNIQUE REFERENCES lots(id),
  kind            text NOT NULL CHECK (kind IN ('SMR','WORKS','SERVICES')),
  method          text NOT NULL,
  customer_id     int NOT NULL REFERENCES customers(party_id),
  executor_id     int NOT NULL REFERENCES executors(party_id),
  subject         text NOT NULL,
  place           text NOT NULL,
  total           bigint NOT NULL CHECK (total > 0),
  vat_rate        int NOT NULL CHECK (vat_rate >= 0),
  advance_percent int NOT NULL CHECK (advance_percent BETWEEN 0 AND 100),
  retention_percent int NOT NULL DEFAULT 0 CHECK (retention_percent BETWEEN 0 AND 100),
  execution_deadline date NOT NULL,
  valid_until     date NOT NULL,
  needs_registration boolean NOT NULL DEFAULT false,
  warranty_months int NOT NULL DEFAULT 12,
  -- Поля типового договора, которых нет в лоте (специфика, сроки устранения замечаний и т. п.).
  terms           jsonb NOT NULL DEFAULT '{}',
  status          text NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT','AWAITING_EXECUTOR','AWAITING_REGISTRATION','ACTIVE','COMPLETED','TERMINATED')),
  sent_on         date,
  effective_date  date,
  completed_on    date,
  commissioned_on date,
  terminated_on   date,
  termination_ground text,
  termination_note   text,
  tech_supervisor_id   int REFERENCES parties(id),
  author_supervisor_id int REFERENCES parties(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (customer_id <> executor_id),
  UNIQUE (customer_id, number)
);

CREATE TABLE contract_items (
  id          serial PRIMARY KEY,
  contract_id int NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
  name        text NOT NULL,
  unit        text NOT NULL,
  qty         bigint NOT NULL CHECK (qty >= 0),
  price       bigint NOT NULL CHECK (price > 0)
);

CREATE TABLE stages (
  id          serial PRIMARY KEY,
  contract_id int NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
  name        text NOT NULL,
  start_date  date NOT NULL,
  end_date    date NOT NULL,
  done_on     date,
  CHECK (end_date >= start_date)
);

CREATE TABLE progress (
  id          serial PRIMARY KEY,
  contract_id int NOT NULL REFERENCES contracts(id),
  item_id     int NOT NULL REFERENCES contract_items(id),
  stage_id    int REFERENCES stages(id) ON DELETE SET NULL,
  qty         bigint NOT NULL CHECK (qty > 0),
  work_date   date NOT NULL,
  note        text NOT NULL DEFAULT '',
  status      text NOT NULL CHECK (status IN ('SUBMITTED','ACCEPTED','REJECTED')),
  review_note text NOT NULL DEFAULT '',
  created_by  int NOT NULL REFERENCES users(id),
  reviewed_by int REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE acts (
  id              serial PRIMARY KEY,
  contract_id     int NOT NULL REFERENCES contracts(id),
  number          int NOT NULL,
  status          text NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT','SENT','EXTENDED','SIGNED','REJECTED','CANCELLED')),
  period_from     date NOT NULL,
  period_to       date NOT NULL,
  amount          bigint NOT NULL CHECK (amount > 0),
  external_number text NOT NULL DEFAULT '',
  sent_on         date,
  review_deadline date,
  signed_on       date,
  signed_at       timestamptz,
  rejected_on     date,
  rejection_reason text,
  extension_reason text,
  advance_offset  bigint NOT NULL DEFAULT 0,
  retention       bigint NOT NULL DEFAULT 0,
  penalty         bigint NOT NULL DEFAULT 0,
  penalty_days    int NOT NULL DEFAULT 0,
  payable         bigint NOT NULL DEFAULT 0,
  esf_number      text NOT NULL DEFAULT '',
  esf_date        date,
  created_by      int NOT NULL REFERENCES users(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (period_to >= period_from),
  UNIQUE (contract_id, number)
);

CREATE TABLE act_lines (
  id       serial PRIMARY KEY,
  act_id   int NOT NULL REFERENCES acts(id) ON DELETE CASCADE,
  item_id  int NOT NULL REFERENCES contract_items(id),
  qty      bigint NOT NULL CHECK (qty > 0),
  price    bigint NOT NULL,
  amount   bigint NOT NULL,
  UNIQUE (act_id, item_id)
);

CREATE TABLE signatures (
  id           serial PRIMARY KEY,
  entity       text NOT NULL CHECK (entity IN ('contract','act','amendment')),
  entity_id    int NOT NULL,
  side         text NOT NULL CHECK (side IN ('CUSTOMER','EXECUTOR','TECH','AUTHOR')),
  user_id      int NOT NULL REFERENCES users(id),
  party_id     int NOT NULL REFERENCES parties(id),
  method       text NOT NULL CHECK (method IN ('EDS','TEST')),
  content_hash text NOT NULL,
  content      text NOT NULL,
  cms          text,
  signer_name  text NOT NULL,
  signer_iin   char(12) NOT NULL,
  signed_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (entity, entity_id, side)
);

CREATE TABLE securities (
  id          serial PRIMARY KEY,
  contract_id int NOT NULL REFERENCES contracts(id),
  kind        text NOT NULL CHECK (kind IN ('PERFORMANCE','ADVANCE')),
  amount      bigint NOT NULL CHECK (amount > 0),
  due_date    date NOT NULL,
  method      text CHECK (method IN ('WALLET','BANK_GUARANTEE','INSURANCE')),
  doc_number  text NOT NULL DEFAULT '',
  provided_on date,
  confirmed_on date,
  returned_on date,
  UNIQUE (contract_id, kind)
);

CREATE TABLE payments (
  id          serial PRIMARY KEY,
  contract_id int NOT NULL REFERENCES contracts(id),
  act_id      int REFERENCES acts(id),
  kind        text NOT NULL CHECK (kind IN ('ADVANCE','ACT','RETENTION')),
  amount      bigint NOT NULL CHECK (amount > 0),
  due_date    date NOT NULL,
  paid        bigint NOT NULL DEFAULT 0 CHECK (paid >= 0),
  paid_on     date,
  CHECK (paid <= amount)
);

CREATE TABLE payment_records (
  id          serial PRIMARY KEY,
  payment_id  int NOT NULL REFERENCES payments(id),
  amount      bigint NOT NULL CHECK (amount > 0),
  paid_on     date NOT NULL,
  doc_number  text NOT NULL,
  created_by  int NOT NULL REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE subcontracts (
  id          serial PRIMARY KEY,
  contract_id int NOT NULL REFERENCES contracts(id),
  name        text NOT NULL,
  bin_iin     char(12) NOT NULL,
  amount      bigint NOT NULL CHECK (amount > 0),
  scope       text NOT NULL
);

CREATE TABLE amendments (
  id           serial PRIMARY KEY,
  contract_id  int NOT NULL REFERENCES contracts(id),
  number       int NOT NULL,
  ground       text NOT NULL,
  description  text NOT NULL,
  new_deadline date,
  old_deadline date NOT NULL,
  old_total    bigint NOT NULL,
  new_total    bigint NOT NULL CHECK (new_total > 0),
  changes      jsonb NOT NULL DEFAULT '[]',
  status       text NOT NULL DEFAULT 'AWAITING_CUSTOMER'
    CHECK (status IN ('AWAITING_CUSTOMER','AWAITING_EXECUTOR','APPLIED','CANCELLED')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  applied_on   date,
  UNIQUE (contract_id, number)
);

-- Справочник типов документов: новые виды добавляются без изменения кода.
CREATE TABLE document_types (
  id       serial PRIMARY KEY,
  -- NULL — системный тип; иначе требование конкретного заказчика к его лотам и договорам.
  owner_id int REFERENCES parties(id),
  title    text NOT NULL,
  scope    text NOT NULL CHECK (scope IN ('PARTY','LOT','APPLICATION','CONTRACT','ACT')),
  kind     text CHECK (kind IN ('SMR','WORKS','SERVICES')),
  required boolean NOT NULL DEFAULT false,
  uploader text NOT NULL DEFAULT 'ANY' CHECK (uploader IN ('ANY','CUSTOMER','EXECUTOR')),
  active   boolean NOT NULL DEFAULT true,
  UNIQUE NULLS NOT DISTINCT (owner_id, title, scope)
);

CREATE TABLE attachments (
  id          serial PRIMARY KEY,
  scope       text NOT NULL CHECK (scope IN ('PARTY','LOT','APPLICATION','CONTRACT','ACT')),
  entity_id   int NOT NULL,
  type_id     int REFERENCES document_types(id),
  filename    text NOT NULL,
  mime        text NOT NULL,
  size        int NOT NULL,
  sha256      text NOT NULL,
  storage_key text NOT NULL UNIQUE,
  party_id    int NOT NULL REFERENCES parties(id),
  user_id     int NOT NULL REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE audit_log (
  id          bigserial PRIMARY KEY,
  at          timestamptz NOT NULL DEFAULT now(),
  user_id     int REFERENCES users(id),
  party_id    int REFERENCES parties(id),
  contract_id int,
  lot_id      int,
  action      text NOT NULL
);

CREATE INDEX ON contracts (customer_id);
CREATE INDEX ON contracts (executor_id);
CREATE INDEX ON progress (contract_id);
CREATE INDEX ON acts (contract_id);
CREATE INDEX ON payments (contract_id);
CREATE INDEX ON attachments (scope, entity_id);
CREATE INDEX ON audit_log (contract_id);

-- Чаты заказчика с исполнителем и обращения в техническую поддержку.
CREATE TABLE conversations (
  id serial PRIMARY KEY, kind text NOT NULL CHECK (kind IN ('CONTRACT','SUPPORT')),
  contract_id int REFERENCES contracts(id) ON DELETE CASCADE, subject text NOT NULL DEFAULT '',
  created_by int NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'CONTRACT' AND contract_id IS NOT NULL) OR (kind = 'SUPPORT' AND contract_id IS NULL)), UNIQUE (kind, contract_id)
);
CREATE TABLE conversation_participants (
  conversation_id int NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id int NOT NULL REFERENCES users(id), party_id int NOT NULL REFERENCES parties(id), PRIMARY KEY (conversation_id, user_id)
);
CREATE TABLE messages (
  id serial PRIMARY KEY, conversation_id int NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender_id int NOT NULL REFERENCES users(id), sender_party_id int NOT NULL REFERENCES parties(id),
  body text NOT NULL DEFAULT '', system boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now(), CHECK (length(body) <= 10000)
);
CREATE TABLE message_attachments (
  id serial PRIMARY KEY, message_id int NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  filename text NOT NULL, mime text NOT NULL, size int NOT NULL CHECK (size > 0), storage_key text NOT NULL UNIQUE, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE message_media (
  id serial PRIMARY KEY, message_id int NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('GIPHY','OPENMOJI')), kind text NOT NULL CHECK (kind IN ('GIF','STICKER')),
  url text NOT NULL, preview_url text NOT NULL, width int NOT NULL DEFAULT 0, height int NOT NULL DEFAULT 0,
  alt text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE conversation_pins (
  conversation_id int NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  pinned_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (conversation_id, user_id)
);
CREATE TABLE conversation_reads (
  conversation_id int NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  last_read_id int NOT NULL, PRIMARY KEY (conversation_id, user_id)
);
CREATE TABLE support_chat_access (
  conversation_id int NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  support_conversation_id int NOT NULL UNIQUE REFERENCES conversations(id) ON DELETE CASCADE,
  requested_by int NOT NULL REFERENCES users(id),
  requested_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (conversation_id, support_conversation_id)
);
CREATE INDEX conversation_participants_party_id_idx ON conversation_participants (party_id);
CREATE INDEX messages_conversation_id_created_at_idx ON messages (conversation_id, created_at);
CREATE INDEX message_attachments_message_id_idx ON message_attachments (message_id);
CREATE INDEX message_media_message_id_idx ON message_media (message_id);
CREATE INDEX conversation_pins_user_id_pinned_at_idx ON conversation_pins (user_id, pinned_at);

-- Журнал действий только дополняется.
CREATE FUNCTION forbid_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Запись неизменяема (%)', TG_TABLE_NAME;
END $$;
CREATE TRIGGER audit_immutable BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER signature_immutable BEFORE UPDATE ON signatures
  FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- Подписанный акт нельзя изменить, кроме сведений о счёте-фактуре.
CREATE FUNCTION protect_signed_act() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'SIGNED' THEN
    IF TG_OP = 'DELETE'
       OR (to_jsonb(NEW) - 'esf_number' - 'esf_date') <> (to_jsonb(OLD) - 'esf_number' - 'esf_date') THEN
      RAISE EXCEPTION 'Подписанный акт нельзя изменить';
    END IF;
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;
CREATE TRIGGER act_protect BEFORE UPDATE OR DELETE ON acts
  FOR EACH ROW EXECUTE FUNCTION protect_signed_act();

-- Строки акта меняются только пока акт в черновике.
CREATE FUNCTION protect_act_lines() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE st text;
BEGIN
  SELECT status INTO st FROM acts WHERE id = COALESCE(NEW.act_id, OLD.act_id);
  IF st IS NOT NULL AND st <> 'DRAFT' THEN
    RAISE EXCEPTION 'Строки отправленного акта нельзя изменить';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;
CREATE TRIGGER act_lines_protect BEFORE INSERT OR UPDATE OR DELETE ON act_lines
  FOR EACH ROW EXECUTE FUNCTION protect_act_lines();

-- Справочник: обязательные документы по Правилам № 687 и типовым договорам.
INSERT INTO document_types (title, scope, kind, required, uploader) VALUES
  ('Отчёт о внутристрановой ценности (приложение 53)', 'ACT', NULL, true, 'EXECUTOR'),
  ('Исполнительная документация и фото объёмов', 'ACT', 'SMR', false, 'EXECUTOR'),
  ('Техническая спецификация', 'LOT', NULL, true, 'CUSTOMER'),
  ('Проектно-сметная документация', 'LOT', 'SMR', false, 'CUSTOMER'),
  ('Документы к заявке', 'APPLICATION', NULL, false, 'EXECUTOR'),
  ('Календарный график производства работ', 'CONTRACT', 'SMR', false, 'EXECUTOR'),
  ('Смета подрядчика', 'CONTRACT', 'SMR', false, 'EXECUTOR'),
  ('Прочие документы по договору', 'CONTRACT', NULL, false, 'ANY'),
  ('Регистрационные документы', 'PARTY', NULL, false, 'ANY'),
  ('Лицензии и разрешения', 'PARTY', NULL, false, 'ANY');
