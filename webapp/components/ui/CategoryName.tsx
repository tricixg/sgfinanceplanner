import { categoryEmoji } from "@/lib/ui/emoji";

/** A category name with its matching emoji. The stored name is left as it is. */
export function CategoryName({ name }: { name: string }) {
  const emoji = categoryEmoji(name);
  return (
    <>
      {emoji ? (
        <span className="cat-emoji" aria-hidden="true">
          {emoji}
        </span>
      ) : null}
      {name}
    </>
  );
}
