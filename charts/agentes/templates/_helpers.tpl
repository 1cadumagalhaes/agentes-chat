{{- define "agentes.name" -}}
agentes
{{- end -}}
{{- define "agentes.fullname" -}}
{{- printf "%s-%s" .Release.Name (include "agentes.name" .) | trunc 63 | trimSuffix "-" -}}
{{- end -}}
{{- define "agentes.labels" -}}
app.kubernetes.io/name: {{ include "agentes.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end -}}
