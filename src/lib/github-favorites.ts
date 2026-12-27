import { invokeCommand } from "./command-error";

export interface GithubFavorite {
  owner: string;
  repo: string;
  note?: string | null;
  includePrerelease: boolean;
  baseline: string | null;
  latest: string | null;
  latestName?: string | null;
  latestPublishedAt?: string | null;
  checkedAt: string | null;
  error: string | null;
}

export function githubFavoriteKey(favorite: Pick<GithubFavorite, "owner" | "repo">): string {
  return `${favorite.owner.toLowerCase()}/${favorite.repo.toLowerCase()}`;
}

export function hasGithubUpdate(favorite: Pick<GithubFavorite, "baseline" | "latest" | "error">): boolean {
  return Boolean(!favorite.error && favorite.baseline && favorite.latest && favorite.baseline !== favorite.latest);
}

export const githubFavorites = () => invokeCommand<GithubFavorite[]>("github_favorites");

export const githubFavoriteAdd = (
  owner: string,
  repo: string,
  options?: { note?: string | null; includePrerelease?: boolean },
) =>
  invokeCommand<GithubFavorite[]>("github_favorite_add", {
    owner,
    repo,
    note: options?.note ?? null,
    includePrerelease: options?.includePrerelease ?? false,
  });

export const githubFavoriteCheck = (favorite: Pick<GithubFavorite, "owner" | "repo">) =>
  invokeCommand<GithubFavorite[]>("github_favorite_check", {
    owner: favorite.owner,
    repo: favorite.repo,
  });

export const githubFavoriteUpdate = (
  favorite: Pick<GithubFavorite, "owner" | "repo">,
  patch: { note: string | null; includePrerelease: boolean },
) =>
  invokeCommand<GithubFavorite[]>("github_favorite_update", {
    owner: favorite.owner,
    repo: favorite.repo,
    note: patch.note,
    includePrerelease: patch.includePrerelease,
  });

export const githubFavoriteAck = (favorite: Pick<GithubFavorite, "owner" | "repo" | "latest">) =>
  invokeCommand<GithubFavorite[]>("github_favorite_ack", {
    owner: favorite.owner,
    repo: favorite.repo,
    expectedTag: favorite.latest,
  });

export const githubFavoriteRemove = (favorite: Pick<GithubFavorite, "owner" | "repo">) =>
  invokeCommand<GithubFavorite[]>("github_favorite_remove", {
    owner: favorite.owner,
    repo: favorite.repo,
  });
