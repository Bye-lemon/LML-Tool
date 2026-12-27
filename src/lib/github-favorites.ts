import { commands as spectaCommands } from "@/lib/generated/specta-bindings";
import { wrapSpecta } from "@/lib/command-error";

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

export const githubFavorites = (): Promise<GithubFavorite[]> =>
  wrapSpecta(spectaCommands.githubFavorites()) as Promise<GithubFavorite[]>;

export const githubFavoriteAdd = (
  owner: string,
  repo: string,
  options?: { note?: string | null; includePrerelease?: boolean },
) =>
  wrapSpecta(
    spectaCommands.githubFavoriteAdd(owner, repo, options?.note ?? null, options?.includePrerelease ?? false),
  ) as Promise<GithubFavorite[]>;

export const githubFavoriteCheck = (favorite: Pick<GithubFavorite, "owner" | "repo">): Promise<GithubFavorite[]> =>
  wrapSpecta(spectaCommands.githubFavoriteCheck(favorite.owner, favorite.repo)) as Promise<GithubFavorite[]>;

export const githubFavoriteUpdate = (
  favorite: Pick<GithubFavorite, "owner" | "repo">,
  patch: { note: string | null; includePrerelease: boolean },
): Promise<GithubFavorite[]> =>
  wrapSpecta(
    spectaCommands.githubFavoriteUpdate(favorite.owner, favorite.repo, patch.note, patch.includePrerelease),
  ) as Promise<GithubFavorite[]>;

export const githubFavoriteAck = (
  favorite: Pick<GithubFavorite, "owner" | "repo" | "latest">,
): Promise<GithubFavorite[]> =>
  wrapSpecta(spectaCommands.githubFavoriteAck(favorite.owner, favorite.repo, favorite.latest ?? "")) as Promise<
    GithubFavorite[]
  >;

export const githubFavoriteRemove = (favorite: Pick<GithubFavorite, "owner" | "repo">): Promise<GithubFavorite[]> =>
  wrapSpecta(spectaCommands.githubFavoriteRemove(favorite.owner, favorite.repo)) as Promise<GithubFavorite[]>;
