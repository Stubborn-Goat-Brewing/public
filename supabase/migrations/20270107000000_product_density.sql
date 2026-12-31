-- Optional per-product density so recipes measured by volume (cups, tbsp)
-- can be costed and depleted against items stocked by weight, and vice versa.
alter table public.products
  add column if not exists grams_per_ml numeric(10,4);

alter table public.products
  drop constraint if exists products_grams_per_ml_check;
alter table public.products
  add constraint products_grams_per_ml_check
  check (grams_per_ml is null or (grams_per_ml > 0 and grams_per_ml <= 25));
