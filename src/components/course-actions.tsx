import { styles } from "@/styles/site.stylex";
import { styleClass } from "@/styles/classes";

import { Button } from "@/components/ui/button";
import { Search } from "lucide-react";

export function SearchReferenceButton({ reference }: { reference: string }) {
  return (
    <Button
      variant="ghost"
      size="icon"
      xstyle={styles.componentsCourseActionsStyle3}
      className="sx-componentsCourseActionsStyle3 ui-text-defined"
      asChild
    >
      <a
        href={`https://www.google.com/search?q=${encodeURIComponent(reference)}`}
        target="_blank"
        rel="noopener noreferrer"
        aria-label="Search reference"
      >
        <Search className={styleClass("appNotFoundStyle11")} />
      </a>
    </Button>
  );
}
