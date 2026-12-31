-- 每次浏览先取最高档。丢失的离开和未观测到的滚动不作零值。
WITH views AS (
    SELECT distinct_id AS visitor, properties.utm_content AS video, properties.lesson_id AS lesson,
           properties.page_view_id AS view_id,
           max(CASE WHEN event = 'page_left' THEN toFloat(properties.active_ms) END) AS duration_ms,
           max(CASE WHEN event = 'scroll_depth' THEN toFloat(properties.percent) END) AS depth
    FROM events
    WHERE properties.site = 'hello_ai' AND properties.environment = 'production'
      AND properties.$host = 'hello.aicodewith.ai'
      AND coalesce(toString(properties.is_test), '') NOT IN ('true', '1')
      AND NOT JSONHas(properties, 'qa_run')
      AND properties.utm_source = 'bilibili' AND properties.utm_medium = 'video'
      AND properties.utm_campaign = 'hello_ai_novice'
      AND properties.utm_content IN ('novice_49b1f38127127cf98e76', 'novice_c0f55a9361916a6bd65b')
      AND properties.lesson_id IS NOT NULL AND properties.page_view_id != '' AND distinct_id != ''
      AND event IN ('$pageview', 'page_left', 'scroll_depth')
      AND timestamp >= toDateTime('2026-12-01 00:00:00', 'Asia/Shanghai')
      AND timestamp < toDateTime('2026-12-08 00:00:00', 'Asia/Shanghai')
    GROUP BY visitor, video, lesson, view_id
    HAVING max(CASE WHEN event = '$pageview' THEN 1 ELSE 0 END) = 1
)
SELECT video, lesson, count(DISTINCT visitor) AS visitors, count(*) AS pageviews,
       count(duration_ms) AS leaves,
       CASE WHEN count(duration_ms) > 0 THEN medianExact(duration_ms) / 1000.0 END AS median_seconds,
       count(depth) AS scrolled, sum(CASE WHEN depth = 25 THEN 1 ELSE 0 END) AS max25,
       sum(CASE WHEN depth = 50 THEN 1 ELSE 0 END) AS max50,
       sum(CASE WHEN depth = 75 THEN 1 ELSE 0 END) AS max75,
       sum(CASE WHEN depth = 100 THEN 1 ELSE 0 END) AS max100
FROM views
GROUP BY video, lesson
ORDER BY video, lesson
