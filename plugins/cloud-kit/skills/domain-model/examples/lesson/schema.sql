create table report (
  id text not null primary key,
  title text not null,
  deadline timestamptz not null,
  lesson_id text
);

-- 1..: reports は 1 個以上（DDL では強制できない）
create table lesson (
  id text not null primary key,
  title text not null,
  shape text not null check (shape in ('single', 'multi')),
  lesson_type_id text not null,
  report_id text,
  check (shape <> 'single' or (report_id is not null))
);

create table lesson_type (
  id text not null primary key,
  name text not null,
  report_count_min numeric not null,
  report_count_max numeric,
  shape text not null check (shape in ('single', 'multi'))
);

alter table lesson add foreign key (lesson_type_id) references lesson_type (id);
alter table lesson add foreign key (report_id) references report (id);
alter table report add foreign key (lesson_id) references lesson (id);
