// Separate synthetic boundary. This is not a substitute for server-side RLS.
// Local listings have no household fields or access to the private inventory.
export type Shelf = {
  groupId: string;
  members: { id: string; active: boolean }[];
  stock: { item: string; quantity: number }[];
  shopping: string[];
};

export function readShelf(shelves: Shelf[], groupId: string, viewer: string) {
  if (!viewer || !groupId) return null;
  const shelf = shelves.find(s => s.groupId === groupId);
  if (!shelf?.members.some(m => m.active && m.id === viewer)) return null;
  return {
    stock: shelf.stock.map(({ item, quantity }) => ({ item, quantity })),
    shopping: [...shelf.shopping],
  };
}
