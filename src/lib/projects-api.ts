import type { Project } from "@/data/projects-data";

const getJson = async <T>(path: string): Promise<T> => {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`Request failed with status ${response.status}`);
  return response.json() as Promise<T>;
};

const sendJson = async <T>(path: string, method: "POST" | "PUT" | "DELETE", body?: unknown): Promise<T> => {
  const response = await fetch(path, {
    method,
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = (await response.json().catch(() => ({}))) as { error?: string } & T;
  if (!response.ok) throw new Error(payload.error || `Request failed with status ${response.status}`);
  return payload;
};

export const getProjects = () => getJson<Project[]>("/api/projects");
export const getProject = (slug: string) => getJson<Project>(`/api/projects/${encodeURIComponent(slug)}`);
export const saveProject = (project: Project, editingSlug?: string) =>
  sendJson<{ project: Project }>(
    editingSlug ? `/api/projects/${encodeURIComponent(editingSlug)}` : "/api/projects",
    editingSlug ? "PUT" : "POST",
    project,
  );
export const deleteProject = (slug: string) =>
  sendJson<{ deleted: boolean; slug: string }>(`/api/projects/${encodeURIComponent(slug)}`, "DELETE");
