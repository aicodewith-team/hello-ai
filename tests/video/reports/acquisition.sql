-- 示例为上海时间 12 月 1 至 7 日注册的两条视频。仅注册步骤筛选视频。
WITH eligible AS (
    SELECT distinct_id AS account, timestamp AS at_time, event AS kind, uuid AS delivery,
           properties.utm_content AS video, properties.utm_source AS src,
           properties.utm_medium AS medium, properties.utm_campaign AS campaign,
           properties.business_type AS business, properties.currency AS currency,
           toFloat(properties.amount) AS amount
    FROM events
    WHERE properties.site = 'main' AND properties.environment = 'production'
      AND toString(properties.is_identified) IN ('true', '1') AND distinct_id != ''
      AND coalesce(toString(properties.is_test), '') NOT IN ('true', '1')
      AND NOT JSONHas(properties, 'qa_run')
      AND event IN ('signup_completed', 'api_key_created', 'first_api_success', 'payment_completed')
      AND timestamp >= toDateTime('2026-12-01 00:00:00', 'Asia/Shanghai')
      AND timestamp < addDays(toDateTime('2026-12-08 00:00:00', 'Asia/Shanghai'), 7)
      AND timestamp <= now()
), registrations AS (
    SELECT account, min(at_time) AS registered, min(video) AS first_video
    FROM eligible
    WHERE kind = 'signup_completed'
      AND at_time < toDateTime('2026-12-08 00:00:00', 'Asia/Shanghai')
    GROUP BY account
    HAVING count(DISTINCT video) = 1
       AND min(CASE WHEN src = 'bilibili' AND medium = 'video' AND campaign = 'hello_ai_novice'
                     AND video IN ('novice_49b1f38127127cf98e76', 'novice_c0f55a9361916a6bd65b')
                    THEN 1 ELSE 0 END) = 1
), steps AS (
    -- 同一事件重投只计一次。事件金额仅供与完成订单核对。
    SELECT account, delivery, kind, min(at_time) AS occurred,
           min(currency) AS unit, min(amount) AS value_paid
    FROM eligible
    WHERE kind IN ('api_key_created', 'first_api_success')
       OR (kind = 'payment_completed' AND business IN ('balance_recharge', 'balance_recharge_usd'))
    GROUP BY account, delivery, kind
    HAVING kind != 'payment_completed'
        OR (count(DISTINCT currency) = 1 AND count(DISTINCT amount) = 1 AND min(amount) > 0)
), per_account AS (
    SELECT r.account, r.first_video, r.registered,
           max(CASE WHEN s.kind = 'api_key_created' THEN 1 ELSE 0 END) AS created_key,
           max(CASE WHEN s.kind = 'first_api_success' THEN 1 ELSE 0 END) AS succeeded,
           max(CASE WHEN s.kind = 'payment_completed' THEN 1 ELSE 0 END) AS paid,
           sum(CASE WHEN s.kind = 'payment_completed' THEN 1 ELSE 0 END) AS payments,
           sum(CASE WHEN s.kind = 'payment_completed' AND s.unit = 'CNY' THEN s.value_paid ELSE 0 END) AS cny,
           sum(CASE WHEN s.kind = 'payment_completed' AND s.unit = 'USD' THEN s.value_paid ELSE 0 END) AS usd
    FROM registrations r
    LEFT JOIN (
        SELECT e.account, e.kind, e.unit, e.value_paid, e.delivery
        FROM steps e INNER JOIN registrations u ON e.account = u.account
        WHERE e.occurred >= u.registered AND e.occurred < addDays(u.registered, 7)
    ) s ON r.account = s.account
    GROUP BY r.account, r.first_video, r.registered
)
SELECT first_video, count(*) AS signups, sum(created_key) AS key_users,
       sum(succeeded) AS callers, sum(paid) AS payers,
       round(100.0 * sum(created_key) / nullIf(count(*), 0), 2) AS key_pct,
       round(100.0 * sum(succeeded) / nullIf(count(*), 0), 2) AS call_pct,
       round(100.0 * sum(paid) / nullIf(count(*), 0), 2) AS paid_pct,
       sum(payments) AS payment_events, round(sum(cny), 2) AS event_cny, round(sum(usd), 2) AS event_usd,
       CASE WHEN addDays(max(registered), 7) > now() THEN '观察中' ELSE '已满窗口' END AS maturity
FROM per_account
GROUP BY first_video
ORDER BY first_video
