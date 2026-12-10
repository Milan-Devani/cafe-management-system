-- Enable Supabase Cron and pg_net and create these secrets in Vault before running.
-- cafe_api_origin: HTTPS Render API origin
-- cafe_cron_secret: same value as Render INTERNAL_CRON_SECRET

select cron.schedule('cafe-api-health', '*/10 * * * *', $job$
  select net.http_get(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'cafe_api_origin') || '/api/health',
    timeout_milliseconds := 60000
  );
$job$);

select cron.schedule('cafe-reactivation', '7 * * * *', $job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'cafe_api_origin') || '/api/internal/reactivation',
    headers := jsonb_build_object('Authorization', 'Bearer ' ||
      (select decrypted_secret from vault.decrypted_secrets where name = 'cafe_cron_secret')),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  );
$job$);
