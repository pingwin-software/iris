import { Fragment } from "react";

import { parseRichText } from "@/lib/rich-text";

/** Renders a free-text value with its **bold** spans as <strong>. */
export function RichText({
  text,
}: {
  text: string | null | undefined;
}): React.JSX.Element {
  return (
    <>
      {parseRichText(text).map((segment, index) =>
        segment.bold ? (
          <strong key={index}>{segment.text}</strong>
        ) : (
          <Fragment key={index}>{segment.text}</Fragment>
        ),
      )}
    </>
  );
}
