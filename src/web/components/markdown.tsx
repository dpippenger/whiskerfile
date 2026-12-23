import { memo } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

/**
 * An answer's headings all look and rank alike, under the panel's own title.
 * Links and images are reduced to their text: an answer can repeat what a
 * document says, and a document could otherwise make the page load an address
 * of its choosing, or lead the reader to it, with a pet's records in it.
 */
const COMPONENTS: Components = {
  h1: "h3",
  h2: "h3",
  h4: "h3",
  h5: "h3",
  h6: "h3",
  a: ({ children }) => <>{children}</>,
  img: ({ alt }) => <>{alt}</>,
  table: ({ children }) => (
    // Scrolls by itself, so a wide table keeps its dates and values on one line and never widens the page.
    <div className="overflow-x-auto rounded-lg border border-border">
      <table className="w-max min-w-full text-left text-xs tabular-nums">{children}</table>
    </div>
  ),
};

/** Shows simple markdown. HTML in it is shown as the text it is, never as elements. */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div className="space-y-3 leading-relaxed break-words [&_h3]:font-semibold [&_li>ol]:mt-1 [&_li>ul]:mt-1 [&_ol]:list-decimal [&_ol]:space-y-1 [&_ol]:pl-5 [&_pre]:overflow-x-auto [&_td]:max-w-48 [&_td]:border-t [&_td]:border-border [&_td]:px-3 [&_td]:py-2 [&_td]:align-top [&_th]:px-3 [&_th]:py-2 [&_th]:font-medium [&_th]:whitespace-nowrap [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-5">
      {/* One tilde means "about" here ("4~5 kg"), so only two strike text through. */}
      <ReactMarkdown remarkPlugins={[[remarkGfm, { singleTilde: false }]]} components={COMPONENTS}>
        {text}
      </ReactMarkdown>
    </div>
  );
});
