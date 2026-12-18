-- Чаты и техподдержка для уже созданных баз. Для новых баз всё это есть в schema.sql.
-- Файл можно выполнять повторно.
ALTER TABLE memberships DROP CONSTRAINT IF EXISTS memberships_role_check;
ALTER TABLE memberships ADD CONSTRAINT memberships_role_check CHECK (role IN ('DIRECTOR','MANAGER','FOREMAN','ACCOUNTANT','ACCEPTOR','SUPERVISOR','SUPPORT'));

CREATE TABLE IF NOT EXISTS conversations (
  id serial PRIMARY KEY, kind text NOT NULL CHECK (kind IN ('CONTRACT','SUPPORT')),
  contract_id int REFERENCES contracts(id) ON DELETE CASCADE, subject text NOT NULL DEFAULT '',
  created_by int NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'CONTRACT' AND contract_id IS NOT NULL) OR (kind = 'SUPPORT' AND contract_id IS NULL)), UNIQUE (kind, contract_id)
);
CREATE TABLE IF NOT EXISTS conversation_participants (
  conversation_id int NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id int NOT NULL REFERENCES users(id), party_id int NOT NULL REFERENCES parties(id), PRIMARY KEY (conversation_id, user_id)
);
CREATE TABLE IF NOT EXISTS messages (
  id serial PRIMARY KEY, conversation_id int NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender_id int NOT NULL REFERENCES users(id), sender_party_id int NOT NULL REFERENCES parties(id),
  body text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now(), CHECK (length(body) <= 10000)
);
ALTER TABLE messages ADD COLUMN IF NOT EXISTS system boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS message_attachments (
  id serial PRIMARY KEY, message_id int NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  filename text NOT NULL, mime text NOT NULL, size int NOT NULL CHECK (size > 0), storage_key text NOT NULL UNIQUE, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS message_media (
  id serial PRIMARY KEY, message_id int NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  provider text NOT NULL, kind text NOT NULL CHECK (kind IN ('GIF','STICKER')),
  url text NOT NULL, preview_url text NOT NULL, width int NOT NULL DEFAULT 0, height int NOT NULL DEFAULT 0,
  alt text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE message_media DROP CONSTRAINT IF EXISTS message_media_provider_check;
ALTER TABLE message_media ADD CONSTRAINT message_media_provider_check CHECK (provider IN ('GIPHY','OPENMOJI'));
CREATE TABLE IF NOT EXISTS conversation_pins (
  conversation_id int NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  pinned_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (conversation_id, user_id)
);
CREATE TABLE IF NOT EXISTS conversation_reads (
  conversation_id int NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  last_read_id int NOT NULL, PRIMARY KEY (conversation_id, user_id)
);
CREATE TABLE IF NOT EXISTS support_chat_access (
  conversation_id int NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  support_conversation_id int NOT NULL UNIQUE REFERENCES conversations(id) ON DELETE CASCADE,
  requested_by int NOT NULL REFERENCES users(id),
  requested_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (conversation_id, support_conversation_id)
);
-- Раньше на один чат было возможно только одно обращение, и вторая сторона подключить поддержку не могла.
ALTER TABLE support_chat_access DROP CONSTRAINT IF EXISTS support_chat_access_pkey;
ALTER TABLE support_chat_access ADD CONSTRAINT support_chat_access_pkey PRIMARY KEY (conversation_id, support_conversation_id);
CREATE INDEX IF NOT EXISTS conversation_participants_party_id_idx ON conversation_participants (party_id);
CREATE INDEX IF NOT EXISTS messages_conversation_id_created_at_idx ON messages (conversation_id, created_at);
CREATE INDEX IF NOT EXISTS message_attachments_message_id_idx ON message_attachments (message_id);
CREATE INDEX IF NOT EXISTS message_media_message_id_idx ON message_media (message_id);
CREATE INDEX IF NOT EXISTS conversation_pins_user_id_pinned_at_idx ON conversation_pins (user_id, pinned_at);
