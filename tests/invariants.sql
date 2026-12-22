SELECT 'duplicate enquiry' AS invariant, coalesce(service_id::text, 'none') || ':' || min(id::text) AS reference
FROM leads GROUP BY mobile_number, service_id HAVING count(*) > 1
UNION ALL
SELECT 'duplicate assignment', lead_id::text FROM lead_assignments GROUP BY lead_id, provider_id HAVING count(*) > 1
UNION ALL
SELECT 'incorrect assignment count', l.id::text FROM leads l LEFT JOIN lead_assignments a ON a.lead_id = l.id
GROUP BY l.id, l.status HAVING count(a.id) <> CASE WHEN l.status = 'ALLOCATED' THEN 3 ELSE 0 END
UNION ALL
SELECT 'invalid or inconsistent quota count', q.id::text
FROM provider_quota_periods q LEFT JOIN lead_assignments a ON a.quota_period_id = q.id
GROUP BY q.id, q.quota_limit, q.used_quota
HAVING q.used_quota < 0 OR q.used_quota > q.quota_limit OR q.used_quota <> count(a.id)
UNION ALL
SELECT 'missing notification job', a.id::text FROM lead_assignments a
LEFT JOIN notification_jobs j ON j.assignment_id = a.id WHERE j.id IS NULL
UNION ALL
SELECT 'assignment outside quota window', a.id::text
FROM lead_assignments a JOIN provider_quota_periods q ON q.id = a.quota_period_id
WHERE a.assigned_at < q.period_start OR a.assigned_at >= q.period_end;
