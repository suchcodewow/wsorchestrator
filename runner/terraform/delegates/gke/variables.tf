variable "region" {
  description = "Region the GKE cluster lives in (for the google provider)."
  type        = string
}

variable "project_id" {
  description = "Project the cluster is in — the per-run project for a GCP workshop, or the shared sandbox project for a no-cloud run."
  type        = string
}

variable "cluster_name" {
  description = "The GKE cluster to install the delegate into (makeClusterName)."
  type        = string
}

variable "location" {
  description = "The cluster's zonal location, e.g. us-west1-a (from the cluster's gke_cluster_location output)."
  type        = string
}

variable "account_id" {
  description = "Harness account id."
  type        = string
}

variable "delegate_token" {
  description = "Org-scoped Harness delegate token."
  type        = string
  sensitive   = true
}

variable "manager_endpoint" {
  description = "Harness manager URL the delegate connects to."
  type        = string
}

variable "delegate_name" {
  description = "Delegate/release name, unique within the org."
  type        = string
}

variable "delegate_image" {
  description = "Delegate container image, resolved from Harness by the runner; empty falls back to the chart default."
  type        = string
  default     = ""
}

variable "delegate_tags" {
  description = "Comma-separated Harness delegate tags; the runner passes the cloud (gcp/azure/aws) so labs can target this cluster's delegate."
  type        = string
  default     = ""
}

variable "delegate_kind" {
  description = "Which delegate this apply installs: legacy (harness-delegate-ng) or runner (Delegate 3.x, for v1 Deploy stages)."
  type        = string
  default     = "legacy"

  validation {
    condition     = contains(["legacy", "runner"], var.delegate_kind)
    error_message = "delegate_kind must be legacy or runner."
  }
}
