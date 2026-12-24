resource "google_cloud_run_v2_service" "app" {
  name                = "workshop-orchestrator"
  location            = var.region
  project             = var.admin_project_id
  deletion_protection = false
  ingress             = "INGRESS_TRAFFIC_ALL"

  # The running image tag is owned by whoever deployed last, not by Terraform.
  # Without this, any `terraform apply` — even one changing something unrelated
  # — would reset the service to var.app_image and silently roll production
  # backwards to whatever tag the operator happened to pass.
  #
  # Consequently `make deploy` no longer goes through Terraform; it calls
  # `gcloud run services update`, the same command the CD trigger uses. Rolling
  # back with `make deploy TAG=<older-sha>` still works, via that path.
  # var.app_image is now only the image this service is *created* with.
  #
  # `scaling` is ignored for a different reason: the config never declares it,
  # but the Cloud Run v2 API always answers with a service-level scaling block
  # filled in with its defaults, which refresh reads back into state. Terraform
  # then sees a block in state that is not in the config and plans to remove it
  # — an update that means nothing to the API, so the block is back on the next
  # read and the same diff returns forever. Nothing is actually drifting: zero
  # min instances is the default, and manual_instance_count is inert outside
  # MANUAL scaling mode.
  # `client` / `client_version` are stamped by whatever last called the API —
  # `gcloud run services update` writes "gcloud"/"583.0.0". The deploy stage of
  # the Harness pipeline makes exactly that call, so without ignoring these the
  # very next `tofu plan` reports a change, and the pipeline's "apply only when
  # the plan reports changes" gate would fire on every single run.
  lifecycle {
    ignore_changes = [
      template[0].containers[0].image,
      scaling,
      client,
      client_version,
    ]
  }

  template {
    service_account = google_service_account.app.email

    # Revision-level scaling — distinct from the service-level `scaling` block
    # ignored above, and safe to declare here.
    #
    # One warm instance, because scaling from zero is not the cost this service
    # actually pays for being idle. The container starts in about a second, but
    # its Postgres pool starts empty, so the first request after an idle period
    # dials Cloud SQL through the connector — and when that dial stalls it
    # stalls for a full 10s. Paired with the pool's idle timeout in
    # `frontend/src/db/index.ts`: that keeps a connection alive across pauses in
    # authoring, and this keeps the container that holds it alive at all.
    #
    # max is 20 rather than the provider default of 100 — it was already set on
    # the service out-of-band, and declaring the block without it would have
    # quietly raised the ceiling. A room of attendees is tens of readers, not
    # hundreds, and a runaway loop against a 1-vCPU database is worth capping.
    scaling {
      min_instance_count = var.app_min_instances
      max_instance_count = 20
    }

    volumes {
      name = "cloudsql"
      cloud_sql_instance {
        instances = [local.cloudsql_connection]
      }
    }

    containers {
      image = var.app_image

      ports {
        # Next.js standalone honors $PORT, which Cloud Run injects.
        container_port = 8080
      }

      volume_mounts {
        name       = "cloudsql"
        mount_path = "/cloudsql"
      }

      # Auth.js v5 behind Cloud Run: trust forwarded headers, and — once the
      # service URL is known — pin AUTH_URL so redirect_uri is never guessed
      # (host-guessing can yield 0.0.0.0:8080, which Google rejects).
      env {
        name  = "AUTH_TRUST_HOST"
        value = "true"
      }

      dynamic "env" {
        for_each = merge(
          local.runner_env,
          { TF_RUNNER_JOB = google_cloud_run_v2_job.runner.name },
          # The instance the backups page lists and restores. Derived from the
          # resource rather than configured, so the page can never be pointed
          # at an instance this deployment does not own.
          { CLOUD_SQL_INSTANCE = google_sql_database_instance.main.name },
          # Where async recordings are kept; derived from the resource, like
          # the instance above, so it is always this deployment's own bucket.
          { RECORDINGS_BUCKET = google_storage_bucket.recordings.name },
          # The job Mimir Studio's uploads and Regenerate buttons start; unset,
          # the app says the studio is not set up. See studio.tf.
          local.studio_enabled ? { MIMIR_STUDIO_JOB = google_cloud_run_v2_job.studio[0].name } : {},
          # Anything but production puts a badge in the header.
          var.environment != "production" ? { APP_ENVIRONMENT = var.environment } : {},
          var.app_url != "" ? { AUTH_URL = var.app_url } : {},
          # Host part of app_url. The proxy redirects any other host here,
          # so www and the run.app URL converge on the one origin Auth.js and
          # the OAuth client agree on. Derived rather than configured
          # separately, so the canonical host can never disagree with AUTH_URL.
          var.app_url != "" ? { CANONICAL_HOST = local.canonical_host } : {},
          # Bootstrap for the first site administrator — everyone else's role
          # is granted from the app's users page.
          length(var.site_admin_emails) > 0
          ? { SITE_ADMIN_EMAILS = join(",", var.site_admin_emails) }
          : {},
          # Bootstrap for the sign-in domains — the rest are managed on the
          # app's Admin settings page, and the two lists are unioned. Unset,
          # with an empty table, means any Google account.
          length(var.allowed_email_domains) > 0
          ? { AUTH_ALLOWED_EMAIL_DOMAINS = join(",", var.allowed_email_domains) }
          : {},
          # Permanent fixtures the Cloud Status page must not call orphans. GCP's
          # own are derived (the admin and sandbox projects), but the billing
          # account also bills the other environment's control plane, and an AWS
          # organization, an Azure subscription or a Harness account can hold
          # long-lived accounts, groups and organizations this deployment never
          # created and can't infer, so they are listed by hand. App-only: the
          # runner has no use for them.
          length(var.gcp_infra_project_ids) > 0
          ? { GCP_INFRA_PROJECT_IDS = join(",", var.gcp_infra_project_ids) }
          : {},
          length(var.aws_infra_account_ids) > 0
          ? { AWS_INFRA_ACCOUNT_IDS = join(",", var.aws_infra_account_ids) }
          : {},
          length(var.azure_infra_resource_groups) > 0
          ? { AZURE_INFRA_RESOURCE_GROUPS = join(",", var.azure_infra_resource_groups) }
          : {},
          length(var.harness_infra_orgs) > 0
          ? { HARNESS_INFRA_ORGS = join(",", var.harness_infra_orgs) }
          : {},
          # The HiBob service user. The token itself is secret-backed, below.
          var.hibob_userid != "" ? { HIBOB_SERVICE_USER_ID = var.hibob_userid } : {},
          # Who may call the Timed Jobs dispatcher's tick: the scheduler's OIDC
          # token must carry this audience and this email (see scheduler.tf).
          {
            TIMED_JOBS_AUDIENCE = local.timed_jobs_audience
            TIMED_JOBS_INVOKER  = google_service_account.scheduler.email
          },
          # The Slack app behind Add to Slack. Its client secret is
          # secret-backed, below.
          var.slack_app_client_id != "" ? {
            SLACK_APP_CLIENT_ID = var.slack_app_client_id
            SLACK_APP_ID        = var.slack_app_id
          } : {},
          # The Canary Wire's Mindtickle tenant. The key pair is secret-backed,
          # below.
          var.mindtickle_company_id != "" ? {
            MT_COMPANY_ID = var.mindtickle_company_id
            MT_REGION     = var.mindtickle_region
          } : {},
          # Google Meetings: the account to offer at sign-in, and the Zoom app
          # its meetings are made through. The Zoom secret is secret-backed, below.
          var.google_meetings_account != "" ? { GOOGLE_USER = var.google_meetings_account } : {},
          var.zoom_client_id != "" ? { ZOOM_CLIENT_ID = var.zoom_client_id } : {},
          # The Workday sync's API client and report. Its client secret and
          # refresh token are secret-backed, below.
          var.workday_client_id != "" ? {
            WORKDAY_CLIENT_ID  = var.workday_client_id
            WORKDAY_TOKEN_URL  = var.workday_token_url
            WORKDAY_REPORT_URL = var.workday_report_url
          } : {},
          # QA's production import: the job calls the app back to finish, with
          # an OIDC token that must carry this audience and runner-sa's email.
          # Unset (production) refuses every call. See production-import.tf.
          local.production_import ? {
            PRODUCTION_IMPORT_AUDIENCE = local.production_import_audience
            PRODUCTION_IMPORT_INVOKER  = google_service_account.runner.email
          } : {},
        )
        content {
          name  = env.key
          value = env.value
        }
      }

      # Secret-backed env vars.
      #
      # The AWS, Azure and Harness credentials are here for the Cloud Status
      # page, which audits all three clouds and the Harness account: Google Cloud
      # answers to the app's own service account (roles/billing.viewer, see
      # iam.tf), but AWS Organizations, Azure Resource Manager and Harness have
      # no such per-service identity in this deployment, so the audit uses the
      # same principals the runner provisions with. Worth being clear-eyed about:
      # these are the AWS management account's key pair, the Azure service
      # principal's secret, and a Harness key that can create and delete
      # organizations — putting them on the public-facing service means a
      # compromise of the app reaches as far as a compromise of the runner
      # already would. The audit itself only ever calls ListAccounts /
      # DescribeOrganization, lists resource groups, and lists Harness
      # organizations. To narrow it, point these at a read-only IAM user, an
      # Azure principal with Reader, and a Harness service account that only
      # views organizations — the code reads the same variable names either way.
      #
      # The cloud ones are added only when that cloud is configured, matching
      # runner_secret_env, so a deployment not using a cloud has no secret to
      # reference. The Harness key is unconditional: every run needs it, so the
      # secret always exists.
      dynamic "env" {
        for_each = merge(
          {
            DATABASE_URL       = "database-url"
            AUTH_SECRET        = "auth-secret"
            AUTH_GOOGLE_ID     = "google-oauth-client-id"
            AUTH_GOOGLE_SECRET = "google-oauth-client-secret"
            HARNESS_API_KEY    = "harness-api-key"
            GITHUB_PAT         = "github-pat"
          },
          var.azure_subscription_id != "" ? { ARM_CLIENT_SECRET = "azure-client-secret" } : {},
          var.aws_access_key_id != "" ? {
            AWS_ACCESS_KEY_ID     = "aws-access-key-id"
            AWS_SECRET_ACCESS_KEY = "aws-secret-access-key"
          } : {},
          var.hibob_userid != "" ? { HIBOB_TOKEN = "hibob-token" } : {},
          nonsensitive(var.deepgram_api_key != "") ? { DEEPGRAM_API_KEY = "deepgram-api-key" } : {},
          nonsensitive(var.anthropic_api_key != "") ? { ANTHROPIC_API_KEY = "anthropic-api-key" } : {},
          nonsensitive(var.slack_bot_token != "") ? { SLACK_BOT_TOKEN = "slack-bot-token" } : {},
          var.slack_app_client_id != "" ? { SLACK_APP_CLIENT_SECRET = "slack-app-client-secret" } : {},
          nonsensitive(var.slack_signing_secret != "") ? { SLACK_SIGNING_SECRET = "slack-signing-secret" } : {},
          var.mindtickle_company_id != "" ? {
            MT_API_KEY    = "mindtickle-api-key"
            MT_SECRET_KEY = "mindtickle-secret-key"
          } : {},
          var.zoom_client_id != "" ? { ZOOM_CLIENT_SECRET = "zoom-client-secret" } : {},
          var.workday_client_id != "" ? {
            WORKDAY_CLIENT_SECRET = "workday-client-secret"
            WORKDAY_REFRESH_TOKEN = "workday-refresh-token"
          } : {},
        )
        content {
          name = env.key
          value_source {
            secret_key_ref {
              secret  = google_secret_manager_secret.s[env.value].secret_id
              version = "latest"
            }
          }
        }
      }

      # Request-based billing: CPU is allocated only while a request is in
      # flight, and the warm min instance is billed at the idle rate between
      # them. The provider leaves CPU always on once `limits` is declared
      # unless this says otherwise, which billed one full vCPU around the
      # clock for a service whose median CPU is near zero. Nothing here works
      # after its response is sent: the timed-jobs tick and the Canary Wire
      # pull run inside their requests, and a recording's join happens before
      # answering (see `frontend/src/lib/recording/recordings.ts`). What
      # `after()` still does — the recordings purge and chunk clean-up — waits
      # for the next request, and the bucket's lifecycle rules catch anything
      # it never gets to.
      #
      # Two vCPUs and the startup boost are for the instance a burst scales
      # out to. On 2026-12-24 a new 1-vCPU instance said "Ready" in 2s but
      # took 15–20s to answer its first requests (static chunks included), so
      # whoever a burst routed there sat on a loading screen. About $32 a month
      # at list prices; the boost itself is pennies.
      resources {
        cpu_idle          = true
        startup_cpu_boost = true
        limits = {
          cpu    = "2"
          memory = "512Mi"
        }
      }
    }
  }

  # See the note on the jobs in runner.tf: the secret versions and the app's
  # accessor grants must land before Cloud Run revalidates the secret refs.
  depends_on = [
    google_project_service.admin,
    google_secret_manager_secret_version.v,
    google_secret_manager_secret_iam_member.app,
  ]
}

# Public web app — anyone can reach the sign-in page; auth is enforced in-app.
resource "google_cloud_run_v2_service_iam_member" "public" {
  name     = google_cloud_run_v2_service.app.name
  location = var.region
  project  = var.admin_project_id
  role     = "roles/run.invoker"
  member   = "allUsers"
}
