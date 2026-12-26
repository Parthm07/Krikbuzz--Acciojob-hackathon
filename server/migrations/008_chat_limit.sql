-- For counting how many messages a fan has just sent.
CREATE INDEX chat_messages_user_idx ON chat_messages (user_id, created_at DESC);
