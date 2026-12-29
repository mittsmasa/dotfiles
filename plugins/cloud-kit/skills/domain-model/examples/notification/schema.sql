create table "user" (
  id text not null primary key,
  name text not null
);

create table "group" (
  id text not null primary key,
  name text not null
);

-- planned: announce
create table notification (
  id text not null primary key,
  body text not null,
  created_at timestamptz not null,
  read_at timestamptz,
  "from" text not null check ("from" in ('system', 'admin', 'user')),
  "to" text not null check ("to" in ('one', 'group', 'all')),
  kind text not null check (kind in ('feedback', 'broadcast', 'social')),
  recipient_id text,
  actor_id text,
  check (kind <> 'feedback' or (recipient_id is not null)),
  check (kind <> 'social' or (actor_id is not null and recipient_id is not null))
);

alter table notification add foreign key (recipient_id) references "user" (id);
alter table notification add foreign key (actor_id) references "user" (id);
