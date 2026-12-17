variable "admin_project_id" {
  description = "Long-running admin project that owns the control plane and state."
  type        = string
}

variable "region" {
  description = "Region for Cloud SQL, Cloud Run, Artifact Registry, GCS."
  type        = string
  default     = "us-central1"
}

variable "workshop_region" {
  description = "Region the runner builds each workshop's own resources in — its VPC and its GKE cluster. Separate from var.region, which is where this control plane lives: the admin project cannot move without rebuilding the database, while the workshops move freely and are moved off us-central1 because its GKE node capacity runs out too often. A run already built stays in the region it was built in."
  type        = string
  default     = "us-west1"
}

variable "gke_zones" {
  description = "Zone letters within workshop_region the runner tries in order when a zone is out of GKE node capacity. Empty uses the runner's own list for the region, which is the right answer for the regions it knows; set this when pointing workshop_region somewhere else (`gcloud compute zones list --filter=\"region:<region>\"`)."
  type        = string
  default     = ""
}

variable "workshops_folder_id" {
  description = "Numeric ID of the folder under which ephemeral workshop projects are created (runner-sa is scoped here)."
  type        = string
}

variable "billing_account_id" {
  description = "Billing account new workshop projects are linked to (format XXXXXX-XXXXXX-XXXXXX)."
  type        = string
}

variable "instructor_groups" {
  description = "Google group addresses granted owner on the workshops folder, so their members administer every project a run creates — workshop, challenge, or sandbox — without a per-run grant. Members outside the Workspace domain (a @harness.io instructor, say) are included, which is the point; a group whose membership is stale hands owner to whoever is still in it."
  type        = list(string)
  default     = []
}

variable "sandbox_project_id" {
  description = "Project id for the long-lived shared testing project no-cloud runs use. Leave empty to derive sbx-<admin_project_id>; set explicitly if that id is already taken (project ids are global and max 30 chars)."
  type        = string
  default     = ""
}

variable "sandbox_apis" {
  description = "APIs enabled on the shared testing project so attendees can use them."
  type        = list(string)
  default     = ["compute.googleapis.com"]
}

variable "tfstate_bucket" {
  description = "GCS bucket (in the admin project) that holds per-run Terraform state for workshops."
  type        = string
}

variable "workspace_domain" {
  description = "Google Workspace domain attendee accounts are created in (e.g. example.com)."
  type        = string
}

variable "workspace_admin_email" {
  description = "Super-admin the runner impersonates via domain-wide delegation to call the Admin SDK."
  type        = string
}

variable "workspace_parent_ou" {
  description = "Parent org unit path the per-workshop OUs are created under."
  type        = string
  default     = "/"
}

variable "harness_account_id" {
  description = "Harness account identifier. Every workshop gets an organization here, with one project per attendee."
  type        = string
}

variable "harness_api_key" {
  description = "Harness API key (PAT or SAT) with rights to create organizations, projects, and invite users. Stored in Secret Manager."
  type        = string
  sensitive   = true
}

variable "harness_ff_token" {
  description = "Token for Harness's internal feature flag service on harness0 (the FFOperations project), which turns on the feature flag groups a workshop was booked with in harness_account_id. Stored in Secret Manager as harness-ff-token and read by the runner alone. Empty leaves those flags unset: the build logs that it skipped them."
  type        = string
  sensitive   = true
  default     = ""
}

variable "github_pat" {
  description = "github_pat"
  type        = string
  sensitive   = true
}

variable "hibob_userid" {
  description = "HiBob service user ID eVals syncs employees with. Empty leaves the sync unconfigured: no secret, no env var, and every run is logged as failed."
  type        = string
  default     = ""
}

variable "hibob_token" {
  description = "Token for hibob_userid. Stored in Secret Manager as hibob-token and read by the app alone."
  type        = string
  sensitive   = true
  default     = ""
}

variable "deepgram_api_key" {
  description = "Deepgram API key (Member role or above) for speech-to-text. Stored in Secret Manager as deepgram-api-key and read by the app alone. Empty leaves transcription off: Check PC records and plays back but shows no transcript."
  type        = string
  sensitive   = true
  default     = ""
}

variable "anthropic_api_key" {
  description = "Claude API key for Mimir's coaching chat. Stored in Secret Manager as anthropic-api-key and read by the app, by the runner for Contribute's grouping and My Content recipes, and, for writing videos, the mimir-studio job. Empty leaves the coach off: the Mimir library still works, and the coach says it is not set up."
  type        = string
  sensitive   = true
  default     = ""
}

variable "eleven_labs_token" {
  description = "ElevenLabs API key the mimir-studio job narrates Mimir's explainer videos with. Stored in Secret Manager as eleven-labs-token; only that job uses it. With anthropic_api_key it turns Mimir Studio on (studio.tf); empty leaves the job out, and Mimir Settings says the studio is not set up."
  type        = string
  sensitive   = true
  default     = ""
}

variable "studio_image" {
  description = "Container image for the mimir-studio job (scripts/explainer-video/Dockerfile). Defaults to a placeholder so the first apply succeeds; the deploy pipelines point the job at the real one."
  type        = string
  default     = "us-docker.pkg.dev/cloudrun/container/hello"
}

variable "slack_app_client_id" {
  description = "Client ID of the Slack app the cohort channel sync acts as (api.slack.com → the app → Basic Information). Not secret. With slack_app_client_secret it puts Add to Slack on Cohort Settings → Slack, whose install saves the bot token in the database, so slack_bot_token is no longer needed. The app's Redirect URLs must include {app_url}/api/auth/callback/google, the one OAuth callback every connection shares. Empty leaves Add to Slack off. QA shares production's Slack workspace, so leave it empty there or keep QA's sync in dry run."
  type        = string
  default     = ""
}

variable "slack_app_id" {
  description = "App ID of that Slack app. Not secret. When set, an install that names any other app is refused."
  type        = string
  default     = ""
}

variable "slack_app_client_secret" {
  description = "Client Secret of that Slack app, for trading Add to Slack's code for the bot token. Stored in Secret Manager as slack-app-client-secret and read by the app alone; created only when slack_app_client_id is set."
  type        = string
  sensitive   = true
  default     = ""
}

variable "slack_signing_secret" {
  description = "Signing Secret of that Slack app (Basic Information), which proves a slash command such as /val is Slack's. Stored in Secret Manager as slack-signing-secret and read by the app alone. Empty refuses every slash command, so /val answers nothing. Both environments share the one app, so both set it."
  type        = string
  sensitive   = true
  default     = ""
}

variable "slack_bot_token" {
  description = "Bot token (xoxb-) for the Slack app that keeps each active bootcamp's cohort channels in step with the Cohorts page; it needs users:read, users:read.email, channels:read, channels:join and channels:manage. Stored in Secret Manager as slack-bot-token and read by the app alone. Empty leaves the channel sync off: every run is logged as not configured. QA shares production's Slack workspace, so leave it empty there or keep QA's sync in dry run."
  type        = string
  sensitive   = true
  default     = ""
}

variable "google_meetings_account" {
  description = "The Google account eVals Settings → Google Meetings sends its invites from, offered as the sign-in hint when an Assessments Administrator connects it. Not secret, and only a hint: the account is whichever one signs in, and its refresh token is stored in the database. Reaches the app as GOOGLE_USER. Never put the account's password anywhere in Terraform."
  type        = string
  default     = ""
}

variable "zoom_client_id" {
  description = "The client id of the user-managed Zoom General App Google Meetings reads attendance through, with only the user-level meeting:read:list_past_instances, meeting:read:list_past_participants, meeting:read:meeting, meeting:write:meeting, meeting:update:meeting and meeting:delete:meeting scopes, plus user:read:user: it reaches the meetings of the one Zoom user an Assessments Administrator connects, and no one else's. Not secret: it grants nothing without zoom_client_secret. Empty leaves Zoom off, and attendance is marked by hand on the Current tab. QA shares production's Google Workspace, so leave it empty there."
  type        = string
  default     = ""
}

variable "zoom_client_secret" {
  description = "The client secret of the Zoom app for zoom_client_id. Stored in Secret Manager as zoom-client-secret and read by the app alone."
  type        = string
  sensitive   = true
  default     = ""
}

variable "mindtickle_company_id" {
  description = "Harness's Mindtickle tenant, which Reporting → Canary Wire pulls from. Not secret: it grants nothing without the key pair. Empty leaves the pull off: no secrets, no env vars, no scheduler job, and the page says Mindtickle isn't configured."
  type        = string
  default     = ""
}

variable "mindtickle_region" {
  description = "The Mindtickle API region for mindtickle_company_id. Harness's tenant is \"us\"; the wrong one shows up as \"404 Learning Site not found!\", not as an auth error."
  type        = string
  default     = "us"
}

variable "mindtickle_api_key" {
  description = "API key of a Mindtickle key pair (Account → Settings → Security and Integrations) for the Canary Wire pull. Read-only use. Stored in Secret Manager as mindtickle-api-key and read by the app alone. Give the deployment its own pair, not a person's."
  type        = string
  sensitive   = true
  default     = ""
}

variable "mindtickle_secret_key" {
  description = "Secret key of the same Mindtickle key pair. Stored in Secret Manager as mindtickle-secret-key and read by the app alone."
  type        = string
  sensitive   = true
  default     = ""
}

variable "workday_client_id" {
  description = "Client id of the Workday API client the Workday sync (Admin Settings → Workday) reads the Sales Bootcamp report with. Not secret. Empty leaves the sync off: no env vars, no secrets, and the page says Workday isn't configured. Production and QA share one client."
  type        = string
  default     = ""
}

variable "workday_token_url" {
  description = "Workday's OAuth token endpoint for workday_client_id. Not secret."
  type        = string
  default     = ""
}

variable "workday_report_url" {
  description = "The address of the Workday Sales Bootcamp report, as JSON. Not secret."
  type        = string
  default     = ""
}

variable "workday_client_secret" {
  description = "Client secret of the Workday API client. Stored in Secret Manager as workday-client-secret and read by the app alone."
  type        = string
  sensitive   = true
  default     = ""
}

variable "workday_refresh_token" {
  description = "Refresh token of the Workday API client, exchanged for a short-lived access token each sync. Stored in Secret Manager as workday-refresh-token and read by the app alone. Production and QA share the one token."
  type        = string
  sensitive   = true
  default     = ""
}

variable "harness_base_url" {
  description = "Harness base URL. Change for a non-SaaS or non-prod cluster (e.g. https://app.harness.io/gratis)."
  type        = string
  default     = "https://app.harness.io"
}

variable "harness_infra_orgs" {
  description = "Organizations in the Harness account that are permanent fixtures, not events. Read only by the app's Cloud Status page. Organizations this orchestrator never tagged are already reported as unmanaged rather than orphaned, so this is only needed for one it did create and means to keep."
  type        = list(string)
  default     = []
}

# --- Azure (required; every deployment carries all three clouds) ---
# Defaulted empty only so a partially-configured tree still plans; a run that
# selects Azure without these fails its preflight. Provisioning an Azure run
# needs a service principal with permissions on two planes:
#   * Azure RBAC, subscription scope: create resource groups + AKS AND create
#     role assignments. Contributor CANNOT create role assignments, so use
#     Owner (simplest), or Contributor + User Access Administrator. It must be
#     able to grant Owner, since challenge mode assigns competitors Owner.
#   * Microsoft Graph, application permissions (admin-consented): User.ReadWrite.All
#     to create/delete attendee Entra users (Directory.ReadWrite.All is a
#     broader superset, not required), plus Application.ReadWrite.OwnedBy for the
#     event's Harness connector app registration. OwnedBy means exactly what it
#     says, so modules/harness-azure-sp names this principal in `owners` — an app
#     it does not own is one it cannot delete, and teardown wedges on the delete.
# Also verify harnessevents.io in the tenant so attendee UPNs match their Google
# address.
variable "azure_subscription_id" {
  description = "Subscription workshop resource groups are created in. Empty leaves Azure off the runner and fails any Azure run at preflight."
  type        = string
  default     = ""
}

variable "azure_tenant_id" {
  description = "Entra tenant attendee users are created in."
  type        = string
  default     = ""
}

variable "azure_client_id" {
  description = "Service-principal (app) client id the azurerm/azuread providers authenticate with. Not a secret."
  type        = string
  default     = ""
}

variable "azure_client_secret" {
  description = "Service-principal client secret. Stored in Secret Manager; only created there when set."
  type        = string
  default     = ""
  sensitive   = true
}

variable "azure_locations" {
  description = "Comma-separated Azure regions for workshop resource groups and AKS clusters, in order. The first is the default; each later one is tried only when the one before it cannot provide the cluster."
  type        = string
  default     = "centralus,southcentralus"
}

variable "azure_infra_resource_groups" {
  description = "Resource groups in the subscription that are permanent fixtures, not workshop runs. Read only by the app's Cloud Status page, which would otherwise have to guess. Groups this orchestrator never tagged are already reported as unmanaged rather than orphaned, so this is only needed for a group it did create and means to keep."
  type        = list(string)
  default     = []
}

# --- AWS (required; every deployment carries all three clouds) ---
# Defaulted empty only so a partially-configured tree still plans; a run that
# selects AWS fails its preflight without these.
# Provisioning an AWS run needs credentials in the Organizations MANAGEMENT
# account with rights to create member accounts and assume
# OrganizationAccountAccessRole into them. The access key id + secret are stored
# in Secret Manager; region and OU are plaintext env on the runner.
variable "aws_access_key_id" {
  description = "Access key id for the Organizations management account. Empty leaves AWS off the runner and fails any AWS run at preflight. Not marked sensitive — it is the identifier half of the key pair (not the secret), so it can gate for_each; the secret access key is what's sensitive."
  type        = string
  default     = ""
}

variable "aws_secret_access_key" {
  description = "Secret access key paired with aws_access_key_id. Stored in Secret Manager."
  type        = string
  default     = ""
  sensitive   = true
}

variable "aws_region" {
  description = "Default AWS region for accounts and EKS clusters."
  type        = string
  default     = "us-east-1"
}

variable "aws_parent_ou_id" {
  description = "OU new member accounts are created under. Empty means the organization root."
  type        = string
  default     = ""
}

variable "aws_account_email_domain" {
  description = "Domain for new accounts' unique root emails (plus-addressed). Defaults to the Workspace domain when empty."
  type        = string
  default     = ""
}

variable "aws_infra_account_ids" {
  description = "Accounts in the organization that are permanent fixtures, not workshop runs. Read only by the app's Cloud Status page: every account in the org bills to the management account, and the management account itself is recognised automatically, so anything else long-lived belongs here or it is reported as an orphan forever."
  type        = list(string)
  default     = []
}

variable "db_tier" {
  description = "Cloud SQL machine tier. Postgres needs a custom/dedicated type (shared-core db-f1-micro/db-g1-small are MySQL-only). db-custom-1-3840 = 1 vCPU / 3.75 GB, the smallest valid Postgres tier."
  type        = string
  default     = "db-custom-1-3840"
}

variable "db_backup_start_time" {
  description = "UTC HH:MM the daily Cloud SQL backup begins. Pick a quiet hour — a backup snapshots the instance, and the window least likely to overlap a workshop provisioning is the middle of the night."
  type        = string
  default     = "03:00"

  validation {
    condition     = can(regex("^([01][0-9]|2[0-3]):[0-5][0-9]$", var.db_backup_start_time))
    error_message = "db_backup_start_time must be 24-hour UTC HH:MM, e.g. \"03:00\"."
  }
}

variable "db_backup_retention_days" {
  description = "How many daily backups to keep, and how many days of write-ahead log to retain for point-in-time recovery. Seven covers the usual 'nobody noticed until Monday' case."
  type        = number
  default     = 7

  validation {
    # Cloud SQL caps transaction log retention at 35 days for PITR.
    condition     = var.db_backup_retention_days >= 1 && var.db_backup_retention_days <= 35
    error_message = "db_backup_retention_days must be between 1 and 35."
  }
}

variable "app_image" {
  description = "Container image for the Next.js app. Defaults to a placeholder so the first apply succeeds; replace once you push the real image."
  type        = string
  default     = "us-docker.pkg.dev/cloudrun/container/hello"
}

variable "runner_image" {
  description = "Container image for tf-runner/tf-scheduler/tf-reaper. Defaults to a placeholder so the first apply succeeds; `make images` builds the real one."
  type        = string
  default     = "us-docker.pkg.dev/cloudrun/container/hello"
}

variable "custom_domains" {
  description = "Domains to serve the app on, e.g. [\"harnessevents.io\", \"www.harnessevents.io\"]. Each gets a Cloud Run domain mapping and a managed cert. Which one is canonical is decided by app_url, not by the order here — the others 308 to it. Empty disables custom domains."
  type        = list(string)
  default     = []

  validation {
    condition     = alltrue([for d in var.custom_domains : can(regex("^[a-z0-9.-]+\\.[a-z]{2,}$", d))])
    error_message = "custom_domains must be bare hostnames — no scheme, port, or trailing slash (e.g. \"harnessevents.io\", not \"https://harnessevents.io/\")."
  }
}

variable "app_url" {
  description = "Public URL of the deployed app (from the app_url output after the first apply). Set this so Auth.js pins AUTH_URL instead of guessing the host."
  type        = string
  default     = ""
}

variable "site_admin_emails" {
  description = "Emails made site administrators when they sign in. Roles are otherwise granted from inside the app, so this is the bootstrap for the first administrator; it can be emptied once one exists."
  type        = list(string)
  default     = []

  validation {
    condition     = alltrue([for e in var.site_admin_emails : can(regex("^[^@\\s]+@[^@\\s]+\\.[a-z]{2,}$", e))])
    error_message = "site_admin_emails must be plain email addresses."
  }
}

variable "allowed_email_domains" {
  description = "Email domains allowed to sign in, unioned with the list administrators manage on the app's Admin settings page and always in force. Normally left empty and set from the app; this is the bootstrap, and the way back in if that list is ever wrong. Empty here and an empty table lets any Google account in. Addresses in site_admin_emails are always allowed regardless. Attendee pages are public and unaffected."
  type        = list(string)
  default     = []

  validation {
    condition     = alltrue([for d in var.allowed_email_domains : can(regex("^[^@\\s]+\\.[a-z]{2,}$", d))])
    error_message = "allowed_email_domains must be bare domains, without an @ or a local part."
  }
}

variable "reaper_schedule" {
  description = "Cron schedule for the reaper that destroys expired workshop runs."
  type        = string
  default     = "*/5 * * * *"
}

variable "scheduler_schedule" {
  description = "Cron schedule for the provisioner that starts scheduled workshops."
  type        = string
  default     = "*/5 * * * *"
}

variable "google_oauth_client_id" {
  description = "Google OAuth 2.0 client ID for sign-in (stored in Secret Manager)."
  type        = string
  sensitive   = true
}

variable "google_oauth_client_secret" {
  description = "Google OAuth 2.0 client secret for sign-in (stored in Secret Manager)."
  type        = string
  sensitive   = true
}

# ---------------------------------------------------------------------------
# Continuous deployment
#
# The pipeline lives in Harness now, so it needs no GitHub wiring from this
# config: Harness holds its own repo connector. See cicd.tf.
# ---------------------------------------------------------------------------

variable "enable_cicd" {
  description = "Grant build-sa the extra IAM it needs to deploy and migrate (run.admin, cloudsql.client, actAs on app-sa/runner-sa, accessor on database-url). False strips it back to build-and-push, which disables the Harness pipeline's deploy and migrate steps by removing their permissions."
  type        = bool
  default     = false
}

# ---------------------------------------------------------------------------
# Environments
#
# This module is applied twice: production (workspace admin_control_plane,
# project administration-459416) and QA (workspace qa_control_plane, project
# harnessevents-qa). Every default below is production's value, so the prod
# workspace sets none of them. See docs/environments.md.
# ---------------------------------------------------------------------------

variable "environment" {
  description = "Which deployment this is. Anything other than \"production\" is shown as a badge in the app's header, so nobody mistakes QA for the real thing."
  type        = string
  default     = "production"
}

variable "app_min_instances" {
  description = "Cloud Run min instances for the app. 1 in production (a cold start stalls the first page for ~10s); QA can scale to zero."
  type        = number
  default     = 1
}

variable "manage_billing_iam" {
  description = "Grant runner-sa billing.user and app-sa billing.viewer on the billing account. Needs billing.admin, which the QA operator (tf-admin-qa) deliberately lacks, so QA sets this false and scripts/qa-bootstrap.sh --grant-billing makes the grants instead."
  type        = bool
  default     = true
}

variable "image_readers" {
  description = "Members granted artifactregistry.reader on this deployment's image repository. QA lists production's build-sa here, so the prod pipeline can promote the exact image QA ran instead of rebuilding it."
  type        = list(string)
  default     = []
}

variable "gcp_infra_project_ids" {
  description = "Projects on the billing account that are another deployment's control plane, so this deployment's Cloud Status page shows them as infra rather than orphans. Its own admin and sandbox projects are recognised without being listed. Production lists QA's; QA lists production's."
  type        = list(string)
  default     = ["harnessevents-qa", "sbx-harnessevents-qa"]
}

variable "developer_members" {
  description = "Members (user:/group:) given read access to this project for debugging: viewer, logs, a Cloud SQL proxy connection, and the database-url secret. Meant for QA; production leaves it empty."
  type        = list(string)
  default     = []
}

variable "production_backup_project" {
  description = "QA only: the project holding production's Cloud SQL instance, whose backups QA's Backups page can import. Empty (production) turns the import off. See production-import.tf."
  type        = string
  default     = ""
}

variable "production_backup_instance" {
  description = "QA only: production's Cloud SQL instance name, with production_backup_project."
  type        = string
  default     = "workshops-db"
}

variable "backup_reader_members" {
  description = "Production only: members (serviceAccount:) that may list and read this deployment's Cloud SQL backups, so QA can import them. QA's app-sa and runner-sa. Empty in QA. See production-import.tf."
  type        = list(string)
  default     = []
}

variable "recordings_retention_days" {
  description = "Days an async recording is kept before the recordings bucket deletes it. Must match RECORDING_RETENTION_DAYS in frontend/src/lib/recording/video.ts, which deletes the app's record of it on the same schedule."
  type        = number
  default     = 90
}
