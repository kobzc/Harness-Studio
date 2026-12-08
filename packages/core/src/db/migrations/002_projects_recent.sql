ALTER TABLE projects ADD COLUMN last_opened_at TEXT NULL;
CREATE INDEX projects_last_opened ON projects (last_opened_at DESC);
