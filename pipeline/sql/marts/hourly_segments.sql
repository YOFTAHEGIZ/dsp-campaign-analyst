-- Hourly segments mart (review gap 4: "break down the flagged hour itself").
-- Grain: one row per advertiser, day, hour, dimension and segment, where dimension is
-- ad_exchange, slot_size (width x height) or region. Lets "What changed" explain an unusual
-- hour with what happened IN that hour, instead of with the whole day.
-- Only segments with impressions get a row; a missing row means 0 impressions.

SELECT advertiser_id, impression_date AS report_date, CAST(hour AS INTEGER) AS hour,
       'ad_exchange' AS dimension, COALESCE(CAST(ad_exchange AS VARCHAR), 'unknown') AS segment,
       COUNT(*) AS impressions, SUM(clicked) AS clicked_impressions,
       CAST(SUM(cost) AS DECIMAL(18, 3)) AS total_cost
FROM fact_impressions
GROUP BY advertiser_id, impression_date, hour, ad_exchange

UNION ALL

SELECT advertiser_id, impression_date, CAST(hour AS INTEGER),
       'slot_size', COALESCE(CAST(ad_slot_width AS VARCHAR) || 'x' || CAST(ad_slot_height AS VARCHAR), 'unknown'),
       COUNT(*), SUM(clicked), CAST(SUM(cost) AS DECIMAL(18, 3))
FROM fact_impressions
GROUP BY advertiser_id, impression_date, hour, ad_slot_width, ad_slot_height

UNION ALL

SELECT advertiser_id, impression_date, CAST(hour AS INTEGER),
       'region', COALESCE(CAST(region AS VARCHAR), 'unknown'),
       COUNT(*), SUM(clicked), CAST(SUM(cost) AS DECIMAL(18, 3))
FROM fact_impressions
GROUP BY advertiser_id, impression_date, hour, region

ORDER BY 1, 2, 3, 4, 5;