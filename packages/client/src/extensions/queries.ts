import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useApi } from "../api/context";
import { keys } from "../api/keys";
import type { BindCredentialInput, ExtensionLevel, ExtensionSource, InstallExtensionInput } from "./types";

/**
 * React Query hooks for extensions (ADR 0275). Writes refresh what they touch; `extension.changed` events
 * (`applyExtensionEvent`) keep the rest live. Errors are the caller's to say (`meta.silent`), translated by code.
 */

export function useExtensions(orgId: string, locale: string, enabled = true) {
  const api = useApi();
  return useQuery({
    queryKey: keys.extensionList(orgId, locale),
    queryFn: () => api.extensions.list(orgId, locale),
    enabled,
    staleTime: 60_000,
  });
}

export function useExtension(orgId: string, extensionId: string | null | undefined, locale: string) {
  const api = useApi();
  return useQuery({
    queryKey: keys.extension(orgId, extensionId ?? "", locale),
    queryFn: () => api.extensions.get(orgId, extensionId ?? "", locale),
    enabled: Boolean(extensionId),
    staleTime: 5 * 60_000,
  });
}

export function useExtensionAgents(orgId: string, extensionId: string | null | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: keys.extensionAgents(orgId, extensionId ?? ""),
    queryFn: () => api.extensions.agents(orgId, extensionId ?? ""),
    enabled: Boolean(extensionId),
  });
}

export function useAgentExtensions(orgId: string, agentId: string | null | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: keys.agentExtensions(orgId, agentId ?? ""),
    queryFn: () => api.extensions.agentExtensions(orgId, agentId ?? ""),
    enabled: Boolean(agentId),
  });
}

/** Reads a package and says what it would be allowed to do; nothing is stored until `useInstallExtension`. */
export function usePreviewExtension(orgId: string) {
  const api = useApi();
  return useMutation({
    meta: { silent: true },
    mutationFn: (input: { source: ExtensionSource; locale: string }) =>
      api.extensions.preview(orgId, input.source, input.locale),
  });
}

export function useInstallExtension(orgId: string) {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    meta: { silent: true },
    mutationFn: (input: InstallExtensionInput & { locale: string }) =>
      api.extensions.install(orgId, input, input.locale),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.extensions(orgId) }),
  });
}

export function useSetExtensionStatus(orgId: string) {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    meta: { silent: true },
    mutationFn: (input: { extensionId: string; status: "active" | "disabled"; locale: string }) =>
      api.extensions.setStatus(orgId, input.extensionId, input.status, input.locale),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.extensions(orgId) }),
  });
}

export function useRemoveExtension(orgId: string) {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    meta: { silent: true },
    mutationFn: (extensionId: string) => api.extensions.remove(orgId, extensionId),
    onSuccess: (_done, extensionId) => {
      qc.removeQueries({ queryKey: keys.extensionAll(orgId, extensionId) });
      return qc.invalidateQueries({ queryKey: keys.extensions(orgId) });
    },
  });
}

export function useSetAgentExtension(orgId: string) {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    meta: { silent: true },
    mutationFn: (input: { agentId: string; extensionId: string; level: ExtensionLevel }) =>
      api.extensions.setAgentLevel(orgId, input.agentId, input.extensionId, input.level),
    onSuccess: (_r, input) =>
      Promise.all([
        qc.invalidateQueries({ queryKey: keys.agentExtensions(orgId, input.agentId) }),
        qc.invalidateQueries({ queryKey: keys.extensionAgents(orgId, input.extensionId) }),
      ]),
  });
}

/** An install's outside services and their keys' state (ADR 0276 §3B.9); never a value. */
export function useExtensionConnections(
  orgId: string,
  extensionId: string | null | undefined,
  locale: string,
  enabled = true,
) {
  const api = useApi();
  return useQuery({
    queryKey: [...keys.extensionConnections(orgId, extensionId ?? ""), locale],
    queryFn: () => api.extensions.connections(orgId, extensionId ?? "", locale),
    enabled: enabled && Boolean(extensionId),
  });
}

/**
 * Who manages credentials changes a service's key: add (new or picked from the Vault), replace, keep the account it now
 * signs in as, remove. Each refreshes the services' state and the Vault's list (an item made, bound or gone).
 */
export function useExtensionCredential(orgId: string, extensionId: string) {
  const api = useApi();
  const qc = useQueryClient();
  const done = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: keys.extensionConnections(orgId, extensionId) }),
      qc.invalidateQueries({ queryKey: keys.vault(orgId) }),
    ]);
  const bind = useMutation({
    meta: { silent: true },
    mutationFn: (input: { name: string; bind: BindCredentialInput }) =>
      api.extensions.bindCredential(orgId, extensionId, input.name, input.bind),
    onSuccess: done,
  });
  const replace = useMutation({
    meta: { silent: true },
    mutationFn: (input: { name: string; parts: Record<string, string> }) =>
      api.extensions.replaceCredential(orgId, extensionId, input.name, input.parts),
    onSuccess: done,
  });
  const confirm = useMutation({
    meta: { silent: true },
    mutationFn: (input: { name: string; account: string }) =>
      api.extensions.confirmCredential(orgId, extensionId, input.name, input.account),
    onSuccess: done,
  });
  const remove = useMutation({
    meta: { silent: true },
    mutationFn: (name: string) => api.extensions.removeCredential(orgId, extensionId, name),
    onSuccess: done,
  });
  const rotate = useMutation({
    meta: { silent: true },
    mutationFn: () => api.extensions.rotateIdentityKey(orgId, extensionId),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.extensionConnections(orgId, extensionId) }),
  });
  return { bind, replace, confirm, remove, rotate };
}
