resource "random_password" "auth_secret" {
  length  = 32
  special = false
}

locals {
  # Cloud Run reaches Cloud SQL over the connector unix socket mounted at
  # /cloudsql/<connection_name>. node-postgres reads host= from the query.
  database_url = format(
    "postgresql://%s:%s@localhost/%s?host=/cloudsql/%s",
    google_sql_user.app.name,
    random_password.db.result,
    google_sql_database.app.name,
    google_sql_database_instance.main.connection_name,
  )

  # Which secrets exist. This drives for_each, so it MUST stay non-sensitive:
  # the conditions gate on non-sensitive vars only (a subscription id, an access
  # key id — the access key id is an identifier, not the secret half). Gating on
  # a sensitive value, or building the map with merge() of a sensitive value,
  # taints the whole collection and Terraform then refuses it as a for_each
  # argument. The optional cloud secrets appear only when that cloud is
  # configured, so no empty Secret Manager version is created.
  secret_ids = concat(
    ["database-url", "auth-secret", "google-oauth-client-id", "google-oauth-client-secret", "harness-api-key", "github-pat"],
    var.azure_subscription_id != "" ? ["azure-client-secret"] : [],
    var.aws_access_key_id != "" ? ["aws-access-key-id", "aws-secret-access-key"] : [],
    # Gated on the service user id, not the token, for the reason above.
    var.hibob_userid != "" ? ["hibob-token"] : [],
    # Deepgram has no non-secret half to gate on. Whether a key was given is
    # not itself a secret, so nonsensitive() lifts the taint off the test.
    nonsensitive(var.deepgram_api_key != "") ? ["deepgram-api-key"] : [],
    # Likewise Claude's, for Mimir's coach.
    nonsensitive(var.anthropic_api_key != "") ? ["anthropic-api-key"] : [],
    # Likewise ElevenLabs', for Mimir Studio's narration.
    nonsensitive(var.eleven_labs_token != "") ? ["eleven-labs-token"] : [],
    # Likewise the feature flag service's token, for the runner.
    nonsensitive(var.harness_ff_token != "") ? ["harness-ff-token"] : [],
    # Likewise the Slack bot token.
    nonsensitive(var.slack_bot_token != "") ? ["slack-bot-token"] : [],
    # Likewise the Slack app's signing secret, for slash commands.
    nonsensitive(var.slack_signing_secret != "") ? ["slack-signing-secret"] : [],
    # Gated on the Slack app's client id, as Mindtickle's is on its tenant.
    var.slack_app_client_id != "" ? ["slack-app-client-secret"] : [],
    # Gated on the tenant, not the key pair, as HiBob's is on its service user.
    var.mindtickle_company_id != "" ? ["mindtickle-api-key", "mindtickle-secret-key"] : [],
    # Gated on the Zoom app's client id, not the secret, as Slack's is.
    var.zoom_client_id != "" ? ["zoom-client-secret"] : [],
    # Gated on the Workday client's id, as Zoom's is on its client id.
    var.workday_client_id != "" ? ["workday-client-secret", "workday-refresh-token"] : [],
  )

  # id -> value, holding the (mostly sensitive) payloads. Only ever looked up by
  # key for a secret's data — never used as a for_each argument — so its
  # sensitivity is fine here. Keys for clouds that are off go unreferenced.
  secret_data = {
    "database-url"               = local.database_url
    "auth-secret"                = random_password.auth_secret.result
    "google-oauth-client-id"     = var.google_oauth_client_id
    "google-oauth-client-secret" = var.google_oauth_client_secret
    "harness-api-key"            = var.harness_api_key
    "github-pat"                 = var.github_pat
    "harness-ff-token"           = var.harness_ff_token
    "azure-client-secret"        = var.azure_client_secret
    "aws-access-key-id"          = var.aws_access_key_id
    "aws-secret-access-key"      = var.aws_secret_access_key
    "hibob-token"                = var.hibob_token
    "deepgram-api-key"           = var.deepgram_api_key
    "anthropic-api-key"          = var.anthropic_api_key
    "eleven-labs-token"          = var.eleven_labs_token
    "slack-bot-token"            = var.slack_bot_token
    "slack-app-client-secret"    = var.slack_app_client_secret
    "slack-signing-secret"       = var.slack_signing_secret
    "mindtickle-api-key"         = var.mindtickle_api_key
    "mindtickle-secret-key"      = var.mindtickle_secret_key
    "zoom-client-secret"         = var.zoom_client_secret
    "workday-client-secret"      = var.workday_client_secret
    "workday-refresh-token"      = var.workday_refresh_token
  }

  # Secrets the runner/reaper/scheduler jobs read. The runner has no use for the
  # OAuth secrets; the rest it now shares with the app, which reads the same
  # Harness and cloud credentials for the Cloud Status audit (see app.tf).
  # Same non-sensitive gating as secret_ids.
  #
  # auth-secret is here for one reason: it is the key material the app seals
  # administrator-entered org secrets with, and the runner has to open them to
  # write them into each workshop's Harness org. It is not used for sessions in
  # the runner — nothing there authenticates anybody.
  runner_secrets = concat(
    ["database-url", "auth-secret", "harness-api-key", "github-pat"],
    nonsensitive(var.harness_ff_token != "") ? ["harness-ff-token"] : [],
    # Contribute asks Claude to group a capture's changes and write My Content
    # recipes (runner/src/contribute/claude.ts). Without it changes are still
    # saved, one card each, and cloud recipes fail with a reason.
    nonsensitive(var.anthropic_api_key != "") ? ["anthropic-api-key"] : [],
    var.azure_subscription_id != "" ? ["azure-client-secret"] : [],
    var.aws_access_key_id != "" ? ["aws-access-key-id", "aws-secret-access-key"] : [],
  )
}

resource "google_secret_manager_secret" "s" {
  for_each = toset(local.secret_ids)

  secret_id = each.value
  project   = var.admin_project_id

  replication {
    auto {}
  }

  depends_on = [google_project_service.admin]
}

resource "google_secret_manager_secret_version" "v" {
  for_each = toset(local.secret_ids)

  secret      = google_secret_manager_secret.s[each.key].id
  secret_data = local.secret_data[each.key]
}

# app-sa reads all four secrets; runner-sa only needs the DB URL.
resource "google_secret_manager_secret_iam_member" "app" {
  for_each = google_secret_manager_secret.s

  secret_id = each.value.secret_id
  project   = var.admin_project_id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.app.email}"
}

# This grant used to be a single resource for the DB URL alone. Without this,
# Terraform would destroy and recreate it, briefly dropping the runner's access.
moved {
  from = google_secret_manager_secret_iam_member.runner_db
  to   = google_secret_manager_secret_iam_member.runner["database-url"]
}

resource "google_secret_manager_secret_iam_member" "runner" {
  for_each = toset(local.runner_secrets)

  secret_id = google_secret_manager_secret.s[each.key].secret_id
  project   = var.admin_project_id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.runner.email}"
}
