-- A data file as the server wrote it before the answers of the examples were kept (schema 1),
-- with two conversions, a song and two rows of numbers. Written by that version, not by hand.
CREATE TABLE jobs (
     id          TEXT PRIMARY KEY,
     status      TEXT NOT NULL,
     revision    INTEGER NOT NULL,
     started_at  INTEGER NOT NULL,  -- when this revision was asked for
     finished_at INTEGER,           -- null while it is going
     tempo_bpm   REAL,
     gpu_job     TEXT,              -- the GPU's own id, while it is transcribing
     crashes     INTEGER NOT NULL,  -- how often the server died during this revision
     parked      INTEGER NOT NULL,  -- 1: the server was stopped, it did not die
     request     TEXT NOT NULL,     -- JSON: what the visitor asked for
     error       TEXT               -- JSON: {code, message}
   ) STRICT;
CREATE TABLE job_parts (
     job  TEXT NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
     part TEXT NOT NULL,            -- clip (a WAV), notes (JSON), result (JSON)
     body BLOB NOT NULL,
     PRIMARY KEY (job, part)
   ) STRICT;
CREATE TABLE uploads (
     id           TEXT PRIMARY KEY,
     file         TEXT NOT NULL,    -- its name in the upload folder
     filename     TEXT,             -- its name on the visitor's device
     bytes        INTEGER NOT NULL,
     probe        TEXT NOT NULL,    -- JSON: length, codec, channels, sample rate
     last_used_at INTEGER NOT NULL
   ) STRICT;
CREATE TABLE steps (
     id               INTEGER PRIMARY KEY,
     job              TEXT NOT NULL,
     revision         INTEGER NOT NULL,
     step             TEXT NOT NULL,
     started_at       INTEGER NOT NULL,
     ms               INTEGER NOT NULL,
     error            TEXT,         -- a code, never a message; null: it worked
     model            TEXT,         -- the version that really ran
     tokens_in        INTEGER,
     tokens_out       INTEGER,
     stop_reason      TEXT,
     gpu_delay_ms     INTEGER,      -- RunPod's delayTime and executionTime
     gpu_execution_ms INTEGER,
     worker           TEXT,         -- JSON: the GPU worker's own timings
     usd_estimate     REAL          -- null: not known, which is not the same as 0
   ) STRICT;
CREATE INDEX steps_by_time ON steps (started_at);
INSERT INTO jobs VALUES ('22222222-2222-4222-8222-222222222222', 'done', 2, 1798113600000, 1798113609500, 121, NULL, 0, 0, '{"prompt":"darker","codegen":"m2s","model":"auto","peakDb":-1,"bpmHint":null,"snippet":{"selStartSec":1,"selEndSec":5,"sourceName":"Song.mp3","sourceDurationSec":60},"source":{"uploadId":"11111111-1111-4111-8111-111111111111","startSec":1,"endSec":5}}', NULL);
INSERT INTO jobs VALUES ('33333333-3333-4333-8333-333333333333', 'error', 1, 1798113601000, 1798113602000, NULL, NULL, 0, 0, '{"prompt":"","codegen":"m2s","model":"auto","peakDb":-1,"bpmHint":null,"snippet":{"selStartSec":1,"selEndSec":5,"sourceName":"Song.mp3","sourceDurationSec":60},"source":{"uploadId":"11111111-1111-4111-8111-111111111111","startSec":1,"endSec":5}}', '{"code":"nothing_heard","message":"nothing"}');
INSERT INTO job_parts VALUES ('22222222-2222-4222-8222-222222222222', 'notes', CAST('{"events":[{"start":0,"end":0.4,"pitch":36,"velocity":100,"program":0,"channel":"drums"},{"start":0.5,"end":0.9,"pitch":45,"velocity":90,"program":38,"channel":"melodic"}],"transcriberMeta":{"adapter":"runpod","modelVersion":"strudel-v2mix"},"timings":{"cutMs":12,"transcribeMs":9000}}' AS BLOB));
INSERT INTO job_parts VALUES ('22222222-2222-4222-8222-222222222222', 'result', CAST('{"revision":2,"code":"s(\"bd sd\")","rawCode":"s(\"bd sd\")","codegen":"m2s","tempoBpm":121,"meta":{"polished":false,"validated":true},"transcriber":{"adapter":"runpod","modelVersion":"strudel-v2mix","modelChoice":"auto"},"timings":{"cutMs":12,"transcribeMs":9000,"generateMs":80}}' AS BLOB));
INSERT INTO uploads VALUES ('11111111-1111-4111-8111-111111111111', '11111111-1111-4111-8111-111111111111.wav', 'Song.mp3', 128044, '{"durationSec":60,"codec":"mp3","channels":2,"sampleRate":44100,"format":"mp3"}', 1798113600000);
INSERT INTO steps VALUES (1, '22222222-2222-4222-8222-222222222222', 1, 'transcribe', 1798113600000, 9000, NULL, 'strudel-v2mix', NULL, NULL, NULL, 100, 8000, NULL, 0.002);
INSERT INTO steps VALUES (2, '22222222-2222-4222-8222-222222222222', 1, 'conversion', 1798113600000, 9500, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL);
PRAGMA user_version = 1;
