import { createContext, useContext } from 'react';

const EMPTY_META = {
  classes: [],
  groups: [],
  subjects: [],
  studentCount: 0,
  subjectCount: 0,
  userCount: 0,
};

export const AppContext = createContext({
  user: null,
  meta: EMPTY_META,
  refreshMeta: async () => null,
  navigate: () => {},
  route: '',
  onPasswordChanged: () => {},
  updateUser: () => {},
  logout: () => {},
});

export function useApp() {
  return useContext(AppContext);
}

export { EMPTY_META };
