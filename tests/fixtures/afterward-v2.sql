-- Synthetic offline fixture from Afterward v0.2.0 (c4ac0fc). No user data.
-- Scope is supplied by the test. Preserve these original rows when adding a new format.
CREATE TABLE meta (name TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
CREATE TABLE memory (
    seq INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    revision INTEGER NOT NULL CHECK (revision>0),
    kind TEXT NOT NULL,
    source TEXT NOT NULL,
    state TEXT NOT NULL,
    level INTEGER NOT NULL CHECK (level BETWEEN 0 AND 2),
    body TEXT NOT NULL CHECK(json_valid(body)),
    happened INTEGER NOT NULL,
    created INTEGER NOT NULL,
    changed INTEGER NOT NULL,
    expires INTEGER,
    utility INTEGER NOT NULL DEFAULT 0
  ) STRICT;
CREATE INDEX by_state ON memory(level,state,kind,changed);
CREATE INDEX expiration ON memory(expires) WHERE expires IS NOT NULL;
CREATE TABLE basis (
    child TEXT NOT NULL REFERENCES memory(id) ON DELETE CASCADE,
    parent TEXT NOT NULL REFERENCES memory(id) ON DELETE CASCADE,
    PRIMARY KEY (child,parent)
  ) STRICT;
CREATE INDEX children ON basis(parent);
CREATE TABLE prior (
    id TEXT NOT NULL REFERENCES memory(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL,
    old TEXT NOT NULL,
    reason TEXT NOT NULL,
    changed INTEGER NOT NULL,
    PRIMARY KEY(id, revision)
  ) STRICT;
CREATE TABLE results (
    id TEXT NOT NULL REFERENCES memory(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL,
    verdict TEXT NOT NULL,
    source TEXT NOT NULL,
    evidence TEXT NOT NULL,
    ts INTEGER NOT NULL,
    PRIMARY KEY(id,revision)
  ) STRICT;
CREATE TABLE seen (
    fingerprint TEXT PRIMARY KEY,
    owner TEXT REFERENCES memory(id) ON DELETE SET NULL
  ) STRICT;
CREATE INDEX owners ON seen(owner);
CREATE TABLE roles (
    owner TEXT NOT NULL REFERENCES memory(id) ON DELETE CASCADE,
    side TEXT NOT NULL,
    role TEXT NOT NULL,
    PRIMARY KEY(owner, side, role)
  ) STRICT;
CREATE INDEX by_role ON roles(side,role);
CREATE TABLE objects (
    owner TEXT PRIMARY KEY REFERENCES memory(id) ON DELETE CASCADE,
    data BLOB NOT NULL CHECK(length(data)<=262144)
  ) STRICT;
CREATE INDEX by_key ON memory(level,json_extract(body,'$.key')) WHERE json_extract(body,'$.key') IS NOT NULL;
CREATE TABLE vectors (
    owner TEXT PRIMARY KEY REFERENCES memory(id) ON DELETE CASCADE,
    space TEXT NOT NULL,
    embedding ANY NOT NULL CHECK(typeof(embedding)='blob' OR (typeof(embedding)='text' AND json_valid(embedding)))
  ) STRICT;
CREATE INDEX by_space ON vectors(space);
CREATE VIRTUAL TABLE words USING fts5(terms, tokenize='unicode61 remove_diacritics 0');
INSERT INTO words(words,rank) VALUES ('secure-delete',1);
INSERT INTO meta VALUES ('salt','c2690d0bebf0b03ebcf1095fbc391850979c23cb268cb6b913c932b083d88c1b');
INSERT INTO memory VALUES (1,'9cb26f0b-05e3-405b-9291-286a1d93e991',2,'episode','user','active',1,'{"text":"Keep the pause."}',1790812800000,1790812800000,1790812800000,NULL,0);
INSERT INTO memory VALUES (2,'f2e9a518-7127-4709-999c-0a880002454f',1,'episode','user','active',1,'{"text":"Audio sample.","key":"audio","payload":{"format":"bytes","schema":"sample.v1","bytes":3,"sha256":"26a66b061e8f48f39927c312f25293959729eee95978e2892d49d3512a5cc092"},"vector":{"space":"v2-test","dimensions":2,"sha256":"434b26042aff3fb844a4c4c6be0d81a079b0ce84cfb8190679024404e5dc4822"}}',1790812800000,1790812800000,1790812800000,NULL,0);
INSERT INTO prior VALUES ('9cb26f0b-05e3-405b-9291-286a1d93e991',1,'{"id":"9cb26f0b-05e3-405b-9291-286a1d93e991","revision":1,"kind":"episode","source":"user","audience":"project","state":"active","text":"Keep the first attempt.","happenedAt":"2026-10-01T00:00:00.000Z","recordedAt":"2026-10-01T00:00:00.000Z","changedAt":"2026-10-01T00:00:00.000Z","utility":0}','Listen again.',1790812800000);
INSERT INTO seen VALUES ('27f17257f0974486fa7effd3900fb48c6640060d44065715f87963380b53a188','9cb26f0b-05e3-405b-9291-286a1d93e991');
INSERT INTO seen VALUES ('97112579c5f810f8331a43b27e36d121afa1563999df5adbfc2756421fc4ad52','9cb26f0b-05e3-405b-9291-286a1d93e991');
INSERT INTO seen VALUES ('83716d280b944f835001ec65637a0de669dd765d7e3de648944fc54f04290a7b','9cb26f0b-05e3-405b-9291-286a1d93e991');
INSERT INTO seen VALUES ('a4bcb2471c9929920136f932bf526c5d297cf79c35d83f960f129d199aa6ddb0','f2e9a518-7127-4709-999c-0a880002454f');
INSERT INTO seen VALUES ('bcaac34b3ce1c1fc352d1557908cc565c91180300ecc6dc6307499bd8e504f2a',NULL);
INSERT INTO seen VALUES ('6caba155113f98e6eda36c91ff498e818c1c2b275e77d5a171c7861a7db87d96',NULL);
INSERT INTO objects VALUES ('f2e9a518-7127-4709-999c-0a880002454f',X'0001FF');
INSERT INTO vectors VALUES ('f2e9a518-7127-4709-999c-0a880002454f','v2-test',X'0000803F00000000');
INSERT INTO words(rowid,terms) VALUES (1,'keep pause');
INSERT INTO words(rowid,terms) VALUES (2,'audio sample sample.v1');
PRAGMA user_version=2;
PRAGMA application_id=1095128146;
