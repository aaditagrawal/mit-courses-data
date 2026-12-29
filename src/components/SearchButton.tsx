import { Search } from "lucide-react";
import { styleClass } from "@/styles/classes";

export function SearchButton({
  onClick,
}: {
  onClick?: React.MouseEventHandler<HTMLButtonElement>;
}) {
  return (
    <button
      type="button"
      data-open-search=""
      aria-haspopup="dialog"
      aria-keyshortcuts="Control+k Meta+k"
      onClick={onClick}
      className={styleClass("componentsCommandMenuStyle15")}
    >
      <Search className={styleClass("appNotFoundStyle11")} />
      <span className={styleClass("componentsCommandMenuStyle17")}>Search courses...</span>
      <kbd aria-hidden="true" className={styleClass("componentsCommandMenuStyle18")}>
        Ctrl+K / ⌘K
      </kbd>
    </button>
  );
}
