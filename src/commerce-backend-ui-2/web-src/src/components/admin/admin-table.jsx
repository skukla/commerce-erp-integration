/* global MutationObserver, ResizeObserver, cancelAnimationFrame, document, requestAnimationFrame */

import {
  Cell,
  Column,
  Row,
  TableBody,
  TableHeader,
  TableView,
} from "@react-spectrum/s2/TableView";
import { useEffect, useRef, useState } from "react";

const FIRST_GUESS_PX = 400;
const BORDER_PX = 2;
const EMPTY_PX = 120;

function rowsHeight(grid) {
  const sized = grid.firstElementChild;
  if (!sized) {
    return 0;
  }
  const laidOut = Number.parseFloat(sized.style.height ?? "") || 0;
  const rows = grid.querySelectorAll('[role="row"]');
  const last = [...rows].at(-1);
  const ends = last
    ? last.getBoundingClientRect().bottom - sized.getBoundingClientRect().top
    : 0;
  return Math.max(laidOut, Math.ceil(ends));
}

function useFitHeight() {
  const ref = useRef(null);
  const [height, setHeight] = useState(FIRST_GUESS_PX);
  useEffect(() => {
    const grid = ref.current?.querySelector('[role="grid"]');
    if (!grid) {
      return;
    }
    const read = () => {
      const px = rowsHeight(grid);
      if (px > 0) {
        setHeight((current) =>
          Math.abs(current - (px + BORDER_PX)) < 1 ? current : px + BORDER_PX,
        );
      }
    };
    read();
    const watch = new MutationObserver(read);
    watch.observe(grid, {
      attributeFilter: ["style"],
      attributes: true,
      childList: true,
      subtree: true,
    });
    const resized = new ResizeObserver(read);
    resized.observe(grid);
    return () => {
      watch.disconnect();
      resized.disconnect();
    };
  }, []);
  return [ref, height];
}

function useRemeasure(rowCount) {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    let current = true;
    let frame = 0;
    document.fonts.ready.then(() => {
      if (!current) {
        return;
      }
      setNarrow(true);
      frame = requestAnimationFrame(() => current && setNarrow(false));
    });
    return () => {
      current = false;
      cancelAnimationFrame(frame);
    };
  }, [rowCount]);
  return narrow;
}

const rowId = (key) => `row:${key}`;

export function AdminTable({ cell, columns, empty, label, onOpen, rows }) {
  const [ref, height] = useFitHeight();
  const narrow = useRemeasure(rows.length);
  const open = onOpen
    ? (id) => {
        const row = rows.find((r) => rowId(r.key) === id);
        if (row) {
          onOpen(row);
        }
      }
    : undefined;
  return (
    <div ref={ref}>
      <TableView
        aria-label={label}
        density="compact"
        onAction={open}
        overflowMode="wrap"
        UNSAFE_className="adm-table"
        UNSAFE_style={{
          height: rows.length === 0 ? Math.max(height, EMPTY_PX) : height,
          ...(narrow ? { width: "calc(100% - 1px)" } : {}),
        }}>
        <TableHeader columns={columns}>
          {(column) => (
            <Column
              id={column.id}
              isRowHeader={column.isRowHeader}
              width={column.width}>
              {column.name}
            </Column>
          )}
        </TableHeader>
        <TableBody
          items={rows}
          renderEmptyState={empty ? () => empty : undefined}>
          {(row) => (
            <Row columns={columns} id={rowId(row.key)}>
              {(column) => <Cell>{cell(row, column.id)}</Cell>}
            </Row>
          )}
        </TableBody>
      </TableView>
    </div>
  );
}
