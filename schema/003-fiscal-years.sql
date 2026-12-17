CREATE TABLE fiscal_year(
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL UNIQUE,
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  active boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by bigint NOT NULL REFERENCES app_user,
  closed_at timestamptz,
  closed_by bigint REFERENCES app_user,
  close_snapshot jsonb,
  CHECK(ends_on>=starts_on AND ends_on-starts_on<=380),
  CHECK(NOT active OR closed_at IS NULL),
  CHECK((closed_at IS NULL)=(closed_by IS NULL) AND (closed_at IS NULL)=(close_snapshot IS NULL))
);
CREATE UNIQUE INDEX one_active_fiscal_year ON fiscal_year(active) WHERE active;
CREATE TABLE fiscal_event(
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  fiscal_year_id bigint NOT NULL REFERENCES fiscal_year,
  actor bigint NOT NULL REFERENCES app_user,
  action text NOT NULL CHECK(action IN('create','activate','close','reopen')),
  note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  snapshot jsonb
);
CREATE INDEX fiscal_event_year ON fiscal_event(fiscal_year_id,id);
ALTER TABLE request_log ADD COLUMN fiscal_year_id bigint REFERENCES fiscal_year;
CREATE INDEX journal_work_time ON journal(created_at,id);
CREATE INDEX stock_move_work_time ON stock_move(created_at,id);
ALTER TABLE market_day ADD COLUMN reopened_at timestamptz;
ALTER TABLE market_day ADD COLUMN reopened_by bigint REFERENCES app_user;
