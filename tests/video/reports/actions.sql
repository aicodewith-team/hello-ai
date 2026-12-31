-- 02 课已核对的两个入口。换课时同步替换目标表，不能由点击反推入口是否存在。
WITH targets AS (
    SELECT '02' AS lesson, 'open_models' AS action
    UNION ALL SELECT '02', 'open_setup_guide'
), activity AS (
    SELECT distinct_id AS visitor, properties.$session_id AS session_key,
           properties.page_view_id AS view_id, properties.utm_content AS video,
           properties.lesson_id AS course, properties.element AS element, event AS kind, timestamp AS at_time
    FROM events
    WHERE properties.site = 'hello_ai' AND properties.environment = 'production'
      AND properties.$host = 'hello.aicodewith.ai'
      AND coalesce(toString(properties.is_test), '') NOT IN ('true', '1')
      AND NOT JSONHas(properties, 'qa_run')
      AND properties.utm_source = 'bilibili' AND properties.utm_medium = 'video'
      AND properties.utm_campaign = 'hello_ai_novice'
      AND properties.utm_content IN ('novice_49b1f38127127cf98e76', 'novice_c0f55a9361916a6bd65b')
      AND properties.page_view_id != '' AND distinct_id != ''
      AND event IN ('$pageview', 'ui_clicked')
      AND timestamp >= toDateTime('2026-12-01 00:00:00', 'Asia/Shanghai')
      AND timestamp < toDateTime('2026-12-08 00:00:00', 'Asia/Shanghai')
), per_view AS (
    SELECT a.visitor, a.session_key, a.view_id, a.video, t.lesson, t.action,
           min(CASE WHEN a.kind = '$pageview' THEN a.at_time END) AS entered,
           max(CASE WHEN a.kind = 'ui_clicked' AND a.element = t.action THEN a.at_time END) AS clicked,
           sum(CASE WHEN a.kind = 'ui_clicked' AND a.element = t.action THEN 1 ELSE 0 END) AS clicks
    FROM activity a INNER JOIN targets t ON a.course = t.lesson
    GROUP BY a.visitor, a.session_key, a.view_id, a.video, t.lesson, t.action
), totals AS (
    SELECT video, lesson, action, sum(clicks) AS raw_clicks,
           count(DISTINCT CASE WHEN entered IS NOT NULL THEN visitor END) AS visitors,
           count(DISTINCT CASE WHEN session_key != '' AND clicked >= entered THEN visitor END) AS actors
    FROM per_view
    GROUP BY video, lesson, action
)
SELECT video, lesson, action, raw_clicks, visitors, actors,
       round(100.0 * actors / nullIf(visitors, 0), 2) AS action_pct
FROM totals
WHERE visitors > 0 OR raw_clicks > 0
ORDER BY video, lesson, action
