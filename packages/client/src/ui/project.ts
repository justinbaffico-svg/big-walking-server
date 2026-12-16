/** Portfolio navigation belongs only to the public solo preview. */
export const PUBLIC_EXPLORE = import.meta.env?.VITE_PUBLIC_EXPLORE === '1';
export const PROJECT_PAGE = 'https://baffico.me/projects/big-walk/';
export function backToProject() {
  location.assign(PROJECT_PAGE);
}
