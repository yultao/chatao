/** Sidebar room label: capitalize the first letter of each word and lowercase the rest. */
export function titleCaseRoomName(name: string): string {
  return name.replace(/[^\s]+/g, (word) => {
    const lower = word.toLocaleLowerCase();
    return lower.charAt(0).toLocaleUpperCase() + lower.slice(1);
  });
}
