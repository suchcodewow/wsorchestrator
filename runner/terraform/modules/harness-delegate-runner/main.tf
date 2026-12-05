# Install a Harness Delegate 3.x (the runner-enabled delegate) into a workshop
# cluster, beside the legacy delegate `harness-delegate` installs.
#
# v1 (Harness 3.0) Deploy stages need it: on the legacy delegate they fail with
# "Failed to connect to 127.0.0.1:3000". Harness publishes no Helm chart for it,
# so the chart here is the Kubernetes manifest Harness gives for a 3.x install,
# minus its upgrader (a workshop cluster lives hours, as with the legacy one) and
# its fixed-size autoscaler.
#
# The caller configures the `helm` provider, so the module is cloud-agnostic.
# Org scope comes from the token, as with the legacy delegate.

resource "helm_release" "delegate" {
  name             = var.delegate_name
  chart            = "${path.module}/chart"
  namespace        = var.namespace
  create_namespace = true

  wait            = true
  atomic          = true
  cleanup_on_fail = true
  timeout         = var.timeout_seconds

  set {
    name  = "delegateName"
    value = var.delegate_name
  }

  set_sensitive {
    name  = "delegateToken"
    value = var.delegate_token
  }

  set {
    name  = "accountId"
    value = var.account_id
  }

  set {
    name  = "managerEndpoint"
    value = var.manager_endpoint
  }

  # Commas are list separators to `helm --set`; escape them so the tags reach
  # HARNESS_DELEGATE_TAGS as one string.
  set {
    name  = "tags"
    value = replace(var.delegate_tags, ",", "\\,")
  }

  set {
    name  = "image"
    value = var.delegate_image
  }
}
