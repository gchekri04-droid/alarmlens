"""Save the analysis as an Excel workbook or a PDF you can send to someone.

    to_excel(a, recs, "report.xlsx", "alarm_log.csv")
    to_pdf(a, recs, "report.pdf", "alarm_log.csv")

Excel: one sheet per table (KPIs, bad actors, chattering, stale, floods, consequential, fleeting, response),
so the numbers can be filtered and charted. PDF: a printable one-page-style summary.
"""
import datetime
from xml.sax.saxutils import escape

import pandas as pd

STATUS_TEXT = {"ok": "OK", "warn": "Watch", "bad": "Action", "na": "Not measured"}


def _kpi_frame(a):
    return pd.DataFrame([{"KPI": k.name, "Value": k.display, "Status": STATUS_TEXT[k.status], "Target": k.target}
                         for k in a.kpis])


def _tables(a):
    """(sheet name, DataFrame, note shown when the table is empty)"""
    top = a.top10.rename(columns={"tag": "Tag", "count": "Activations", "message": "Message",
                                  "priority": "Priority", "share_pct": "Share of load (%)"})
    chat = a.chattering.rename(columns={"tag": "Tag", "message": "Message", "bursts": "Bursts",
                                        "activations": "Activations"})
    stale = a.stale.rename(columns={"tag": "Tag", "message": "Message", "priority": "Priority",
                                    "active_since": "Active since", "hours_active": "Hours active"})
    floods = a.floods.rename(columns={"start": "Start", "windows": "10-min periods", "alarms": "Alarms",
                                      "peak": "Peak in 10 min", "minutes": "Minutes"})
    cons = a.consequential.rename(columns={"leader": "Leader (alarms first)", "follower": "Follower (comes after)",
                                           "times": "Times", "leader_activations": "Leader activations",
                                           "confidence_pct": "Follows (%)", "median_delay_s": "Median delay (s)"})
    fleet = a.fleeting.rename(columns={"tag": "Tag", "message": "Message", "fleeting": "Fleeting",
                                       "activations": "Activations", "fleeting_pct": "% fleeting",
                                       "median_on_s": "Median time on (s)"})
    out = [("Bad actors", top, "No alarms."),
           ("Chattering", chat, "No chattering alarms."),
           ("Stale", stale, "No stale alarms."),
           ("Floods", floods, "No flood episodes."),
           ("Consequential", cons, "No consequential alarm pairs found."),
           ("Fleeting", fleet, "No fleeting alarms.")]
    slow = a.response.get("slowest") if a.response.get("has_acks") else None
    if slow is not None:
        out.append(("Response", slow.rename(columns={"tag": "Tag", "message": "Message",
                                                     "median_min": "Median ack (min)",
                                                     "unacked": "Never acknowledged",
                                                     "activations": "Activations"}), "No acknowledgements."))
    return out


def to_excel(a, recs, path, source):
    with pd.ExcelWriter(path, engine="openpyxl") as xw:
        head = pd.DataFrame({"AlarmLens": [
            f"Source: {source}",
            f"Period: {a.start:%Y-%m-%d %H:%M} to {a.end:%Y-%m-%d %H:%M}",
            f"Activations: {a.total_activations:,}",
            f"Created: {datetime.datetime.now():%Y-%m-%d %H:%M}"]})
        head.to_excel(xw, sheet_name="Summary", index=False)
        _kpi_frame(a).to_excel(xw, sheet_name="Summary", index=False, startrow=6)
        recs_df = pd.DataFrame({"Recommended actions": [f"{i}. {r}" for i, r in enumerate(recs, 1)]})
        recs_df.to_excel(xw, sheet_name="Summary", index=False, startrow=8 + len(a.kpis))
        for name, df, empty in _tables(a):
            (df if not df.empty else pd.DataFrame({name: [empty]})).to_excel(xw, sheet_name=name, index=False)
        mix = a.priority_mix.rename("Share (%)").rename_axis("Priority").reset_index()
        mix.to_excel(xw, sheet_name="Priority mix", index=False)
        per10 = a.per_10min.rename("Alarms").rename_axis("10-min period").reset_index()
        per10.to_excel(xw, sheet_name="Alarms per 10 min", index=False)
        for ws in xw.book.worksheets:  # readable column widths, header row stays visible
            for col in ws.columns:
                width = max(len(str(c.value)) if c.value is not None else 0 for c in col)
                ws.column_dimensions[col[0].column_letter].width = min(max(10, width + 2), 70)
            ws.freeze_panes = "A2"
    return path


def _p(text):
    """Text for the PDF: escaped, and with the few symbols the built-in font lacks replaced."""
    return escape(str(text)).replace("≤", "&lt;=").replace("≥", "&gt;=").replace("→", "-&gt;")


def to_pdf(a, recs, path, source, sample=False, ai_text=None):
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import getSampleStyleSheet
    from reportlab.lib.units import mm
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    ss = getSampleStyleSheet()
    body, small, h1, h2 = ss["BodyText"], ss["BodyText"].clone("small", fontSize=8, leading=10), ss["Title"], ss["Heading2"]
    colour = {"ok": "#1f8a4c", "warn": "#b7791f", "bad": "#c53030", "na": "#5b6b80"}
    grid = TableStyle([("FONT", (0, 0), (-1, 0), "Helvetica-Bold", 8), ("FONT", (0, 1), (-1, -1), "Helvetica", 8),
                       ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#e8eef3")),
                       ("GRID", (0, 0), (-1, -1), 0.25, colors.HexColor("#b0bec5")),
                       ("VALIGN", (0, 0), (-1, -1), "TOP")])

    def table(df, widths=None, cols=None):
        df = df[cols] if cols else df
        rows = [[Paragraph(_p(c), small) for c in df.columns]]
        for _, r in df.iterrows():
            rows.append([Paragraph(_p(f"{v:%Y-%m-%d %H:%M}" if isinstance(v, pd.Timestamp) else v), small) for v in r])
        t = Table(rows, colWidths=widths, repeatRows=1)
        t.setStyle(grid)
        return t

    story = [Paragraph("AlarmLens report", h1),
             Paragraph(_p(f"{source} · {a.start:%d %b %Y %H:%M} to {a.end:%d %b %Y %H:%M} · "
                          f"{a.total_activations:,} activations") + (" · SAMPLE DATA" if sample else ""), body),
             Spacer(1, 4 * mm), Paragraph("Alarm KPIs", h2)]
    kpi_rows = [[Paragraph("<b>KPI</b>", small), Paragraph("<b>Value</b>", small),
                 Paragraph("<b>Status</b>", small), Paragraph("<b>Target</b>", small)]]
    for k in a.kpis:
        kpi_rows.append([Paragraph(_p(k.name), small), Paragraph(_p(k.display), small),
                         Paragraph(f'<font color="{colour[k.status]}"><b>'
                                   f'{STATUS_TEXT[k.status]}</b></font>', small),
                         Paragraph(_p(k.target), small)])
    kt = Table(kpi_rows, colWidths=[42 * mm, 20 * mm, 18 * mm, 95 * mm], repeatRows=1)
    kt.setStyle(grid)
    story += [kt, Spacer(1, 3 * mm), Paragraph("Recommended actions", h2)]
    story += [Paragraph(f"{i}. {_p(r)}", body) for i, r in enumerate(recs, 1)]
    if ai_text:
        story += [Paragraph("AI summary (local model, check before acting)", h2), Paragraph(_p(ai_text), body)]
    widths = {"Bad actors": [48 * mm, 20 * mm, 67 * mm, 18 * mm, 22 * mm]}
    for name, df, empty in _tables(a):
        story += [Paragraph(name, h2), table(df, widths.get(name)) if not df.empty else Paragraph(_p(empty), body)]
    story += [Spacer(1, 4 * mm),
              Paragraph(_p("Benchmarks are ISA-18.2 / EEMUA 191 style guidance, not limits for your plant. "
                           "Review every change through your site's alarm management and change control."), small)]
    SimpleDocTemplate(path, pagesize=A4, leftMargin=16 * mm, rightMargin=16 * mm, topMargin=14 * mm,
                      bottomMargin=14 * mm, title="AlarmLens report").build(story)
    return path
