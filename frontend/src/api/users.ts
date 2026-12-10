import { api } from "./client";


export interface UserSearchResult {
  id: string;
  username: string;
  last_seen: string;
}

/** GET /api/v1/users/search?username={username} → UserSearchResult */
export const usersApi = {
  search: (username: string) =>
    api.get<UserSearchResult>(`api/v1/users/search?username=${encodeURIComponent(username)}`),
};
