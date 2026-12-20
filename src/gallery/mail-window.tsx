/** A plain mail window drawn from the skin's own surfaces, for the galleries of the Quick bar and its point layer
 * (quick-bar.tsx, point-overlay.tsx): the app the person points at. Fixtures only. Not shipped in the app. */

// A plain mail icon drawn for the gallery (48 px PNG), standing in for the app's own icon.
export const mailIcon = "iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAYAAABXAvmHAAAC+ElEQVR4nOyav2/TQBTHn52UJSxISFAKQ7OwNlOHNkFi6ogE/0CFxEgXFtqObVlYwohU9R8AibFTJZJ2yJSsLOkApUVCYmmWoNjc984Xzmn941zb8VX9SKdG9sX3vu/euzv3pUwR1Dd+PieyV9jHRdaqrFUoWwas9VnrEDn77e0Hn8M6W0E3ltfP1ixy35BlPaRp4ro/XLLeH+7cb152+4KApc2Tx7Zrf2S3GlQo3JZjOa+Otua+qVd9AupvT5aoVPpCLt2lImLRbxqNnrXfzR39v+TBPU+lw8IaL2EiHBoty5mw5XUeNkU3HjAbRYgLuAAkbPFiPgyrIWz2BPDVxjCkzZa3zn8iI3FelL1NylDsFSaA77CmsggBVTKXKgTEOtvU5m/RAmt5sXdwHqdbpRyn14eXd3I1HtTmZ+j17p/IfnZUh9Wnt3M3HmDMWoxxY82ApHc8pO7xX8oSeF46DH+7bMwwtAQAIWJIWVDjXp/R+k5kCKnAI02WDwirtMEzmwlyTXsGxGAV3vYOBnFXi0DgdTwraZ5p54A6EAYGSUXA6/IZSdEKISQwvO43okKtrXtaYQWvi+/4jRczOiAdtASIQc6psfnrUiFxRGBPQayrYGbFM/VnMlEOADmY6sWw3AgKlzW2WV1lVUssAMBItEnj1NwIStI0FgBwJQGSsNmYBOEC49PaS7RzIIig3PD3GfDzTZobYSozoAIh8LIaNml7XSV1AQCGdneH41UpjVgPIhMBkiwNl6SWA9PiRsC00coBflbP4Ch9YQwNIgX0+NInNqSFnF/s4xAZQlgSexm9gYUh9o7oVYz9a/HMpRisZhw6KjqvrQgh7P2RbxV5rOkJGCCE+mQufQjokLl0bJQyyVicfV4jq6+ffp96OVUXVn5t78w+4sso6rBkGNLmcZWyvnH61Zw6mdtqb88+wafxRoYiMq/DFh2UWWGrx1gAr7uyInKhRXiFbrVa7ztKoAKOIjKmiAqH24JtapUeXL8fe0xS9J/b/AMAAP//84VM4wAAAAZJREFUAwDJmT1ROWFgQQAAAABJRU5ErkJggg==";

const mails = [["Finance", "Q4 numbers"], ["Marie Roy", "Q4 budget review"], ["IT desk", "Laptop refresh"], ["Board", "Agenda, Dec 18"]];
const lines = [["Licences", "42 000 $", "+4 %"], ["Hardware", "18 500 $", "-12 %"], ["Cloud", "27 300 $", "+9 %"]];

export function MailWindow() {
  return (
    <div className="absolute inset-0 flex bg-panel text-[13px] text-ink">
      <aside className="w-[164px] border-r-[0.5px] border-hairline bg-sidebar px-2 py-2.5">
        <div className="mb-3 ml-1 flex gap-1.5">{[0, 1, 2].map(i => <i key={i} className="size-2.5 rounded-full bg-raised-hover" />)}</div>
        <div className="mb-1.5 ml-1 text-[12px] font-semibold text-ink-secondary">Inbox</div>
        {mails.map(([who, what], i) => <div key={who} className={"flex h-10 items-center gap-2 rounded-lg px-1.5 " + (i === 1 ? "bg-sidebar-selected" : "")}>
          <span className="size-[22px] shrink-0 rounded-full bg-raised" />
          <span><b className="block text-[12.5px] font-semibold">{who}</b><i className="block text-[11.5px] text-ink-secondary not-italic">{what}</i></span>
        </div>)}
      </aside>
      <main className="relative flex-1">
        <h1 className="absolute top-[22px] left-3 text-[18px] leading-7 font-semibold">Q4 budget review</h1>
        <p className="absolute top-[62px] left-3 w-[344px] text-[13px] leading-[18px] text-ink-secondary">
          Hi team, here is the Q4 budget before Thursday&apos;s meeting. Licences went up, hardware went down. Can someone check the cloud line before I send it to the board?
        </p>
        <table className="absolute top-[132px] left-3 w-[344px] border-collapse text-[12.5px]">
          <thead><tr>{["Line", "Q4", "vs Q3"].map(h => <th key={h} className="h-4 border-b-[0.5px] border-hairline px-1.5 py-[3px] text-left font-medium text-ink-tertiary">{h}</th>)}</tr></thead>
          <tbody>{lines.map(cells => <tr key={cells[0]}>{cells.map(c => <td key={c} className="h-4 border-b-[0.5px] border-hairline px-1.5 py-[3px]">{c}</td>)}</tr>)}</tbody>
        </table>
        <div className="absolute top-[240px] left-3 flex gap-2">{["Reply", "Forward"].map(b => <span key={b} className="rounded-full bg-raised px-3 py-[5px] text-[12px]">{b}</span>)}</div>
      </main>
    </div>
  );
}
