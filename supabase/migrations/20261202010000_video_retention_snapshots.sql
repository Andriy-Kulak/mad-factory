-- Range-level responses preserve Meta's own averages and histograms; do not average daily curves.
create table if not exists meta_ads_video_retention (
  product_id uuid not null references products(id) on delete cascade,
  ad_id text not null references meta_ads_ads(id) on delete cascade,
  since date not null,
  until date not null,
  ad_account_id text not null,
  creative_id text,
  account_timezone text not null,
  currency text not null,
  request jsonb not null,
  insights jsonb not null,
  fetched_at timestamptz not null,
  primary key (product_id, ad_id, since, until),
  check (since <= until)
);
alter table meta_ads_video_retention enable row level security;
comment on table meta_ads_video_retention is 'Exact range Meta Insights snapshots. Histograms retain API buckets; array indexes are not seconds. Missing metrics are unavailable, not zero.';
