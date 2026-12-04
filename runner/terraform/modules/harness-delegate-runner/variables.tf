variable "delegate_name" {
  description = "Delegate name; also the Helm release name. DNS-1123, unique within the org."
  type        = string
}

variable "delegate_token" {
  description = "An ORG-scoped Harness delegate token, the same one the legacy delegate registers with."
  type        = string
  sensitive   = true
}

variable "account_id" {
  description = "Harness account id the delegate registers to."
  type        = string
}

variable "manager_endpoint" {
  description = "Harness manager URL the delegate connects out to, e.g. https://app.harness.io."
  type        = string
}

variable "delegate_image" {
  description = "The Delegate 3.x image."
  type        = string
}

variable "delegate_tags" {
  description = "Comma-separated delegate tags (HARNESS_DELEGATE_TAGS)."
  type        = string
  default     = ""
}

variable "namespace" {
  description = "Namespace the delegate runs in. v1 Deploy stages start their step pod here too: the org variable deploy_runner_namespace that lab content reads names it."
  type        = string
  default     = "harness"
}

variable "timeout_seconds" {
  description = "How long to wait for the rollout before failing the release."
  type        = number
  default     = 600
}
