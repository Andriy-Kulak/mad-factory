-- Nullable fields distinguish historical/unavailable metrics from measured zero.
alter table meta_ads_ad_daily
  add column if not exists video_plays integer,
  add column if not exists video_avg_watch_seconds numeric,
  add column if not exists video_p75 integer,
  add column if not exists video_p95 integer,
  add column if not exists video_play_curve jsonb;

comment on column meta_ads_ad_daily.video_avg_watch_seconds is
  'Meta average watch time in seconds for this day. Do not sum or average daily averages to represent a date range.';
comment on column meta_ads_ad_daily.video_play_curve is
  'Raw video_play_curve_actions histogram. Indices are not one-second timestamps; preserve Meta bins and do not average curves across days.';
