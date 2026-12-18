CREATE TABLE dashboard_note(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 actor bigint NOT NULL REFERENCES app_user,
 note_day date NOT NULL DEFAULT ((now() AT TIME ZONE 'Asia/Tehran')::date),
 note_text text NOT NULL CHECK(char_length(btrim(note_text)) BETWEEN 1 AND 500),
 reminder_on date,
 created_at timestamptz NOT NULL DEFAULT now(),
 dismissed_at timestamptz,
 CHECK(reminder_on IS NULL OR reminder_on>=note_day)
);
CREATE INDEX dashboard_note_daily ON dashboard_note(actor,note_day DESC,id DESC);
CREATE INDEX dashboard_note_reminders ON dashboard_note(actor,reminder_on,id) WHERE reminder_on IS NOT NULL AND dismissed_at IS NULL;
