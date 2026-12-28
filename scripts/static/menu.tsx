import Link from "./adapters";
import { BookOpen, GraduationCap, Search, X } from "lucide-react";
import { styleClass } from "@/styles/classes";
import { styles } from "@/styles/site.stylex";

function ResultTemplate({ degree }: { degree: boolean }) {
  return (
    <template id={degree ? "degree-option" : "course-option"}>
      <Link
        href="/"
        cmdk-item=""
        role="option"
        aria-selected="false"
        data-selected="false"
        tabIndex={-1}
        className={styleClass("componentsUiCommandStyle12")}
      >
        {degree ? (
          <GraduationCap className={styleClass("componentsCommandMenuStyle2")} />
        ) : (
          <BookOpen className={styleClass("componentsCommandMenuStyle2")} />
        )}
        <div className={styleClass("componentsCommandMenuStyle5")}>
          <div className={styleClass("appMiniProjectsPageStyle8")}>
            {!degree && (
              <span data-code="" className={styleClass("componentsCommandMenuStyle11")} />
            )}
            <span data-title="" className={styleClass("componentsCommandMenuStyle6")} />
            {!degree && (
              <span data-dept="" className={styleClass("componentsCommandMenuStyle13")} />
            )}
          </div>
          <span
            data-snippet=""
            className={styleClass(
              degree ? "componentsCommandMenuStyle7" : "componentsCommandMenuStyle14",
            )}
          />
        </div>
      </Link>
    </template>
  );
}

export function SearchDialog({ index }: { index: string }) {
  return (
    <dialog
      id="palette"
      aria-label="Search courses and degrees"
      data-index={index}
      className={styleClass("componentsUiDialogStyle2", styles.componentsUiCommandStyle3)}
    >
      <div className={styleClass("componentsUiCommandStyle1") + " sx-componentsUiCommandStyle4"}>
        <div className={styleClass("componentsCommandMenuStyle1")}>
          <Search className={styleClass("componentsCommandMenuStyle2")} />
          <input
            autoComplete="off"
            role="combobox"
            aria-autocomplete="list"
            aria-controls="matches"
            aria-expanded="true"
            aria-label="Search courses, degrees, or content"
            placeholder="Search courses, degrees, or content..."
            className={styleClass("componentsCommandMenuStyle3")}
          />
        </div>
        <div
          id="matches"
          role="listbox"
          aria-label="Results"
          className={styleClass("componentsUiCommandStyle8")}
        >
          <output id="progress" className={styleClass("componentsUiCommandStyle9")}>
            Searching...
          </output>
          <div
            cmdk-group=""
            role="group"
            aria-label="Degrees"
            id="degrees"
            hidden
            className={styleClass("componentsUiCommandStyle10")}
          >
            <div cmdk-group-heading="">Degrees</div>
            <ResultTemplate degree={true} />
          </div>
          <div
            cmdk-group=""
            role="group"
            aria-label="Courses"
            id="courses"
            hidden
            className={styleClass("componentsUiCommandStyle10")}
          >
            <div cmdk-group-heading="">Courses</div>
            <ResultTemplate degree={false} />
          </div>
        </div>
      </div>
      <button type="button" aria-label="Close" className={styleClass("componentsUiDialogStyle3")}>
        <X />
      </button>
    </dialog>
  );
}
