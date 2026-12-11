-- HSEMS tutorial: which lessons each person has finished. The only thing the
-- tutorial saves; every lesson itself runs on dummy data in the browser.
CREATE TABLE IF NOT EXISTS tutorial_progress (
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lesson_id text NOT NULL,
  completed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, lesson_id)
);
