import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Button, message, Space, Spin } from 'antd';
import { PrinterOutlined, CloseOutlined, DownloadOutlined } from '@ant-design/icons';
import { useParams } from 'react-router-dom';
import { docApi, type DocLine } from '../api/doc';
import { COMPANY } from '../config/company';
import { fmtMoney, toChineseAmount } from '../utils/cn-money';
import { exportElementToPng, pngFileName } from '../utils/export-png';
import qrcode from "../assets/qr.png";
// import qrcode2 from "../assets/qr2.png";

/** 针式纸上每页固定 8 行明细；不足补空行，超过自动分页 */
const ROWS_PER_PAGE = 8;

/**
 * 纸张宽度（mm），必须与 index.css 里 .print-paper 的 width 保持一致。
 * 1in = 25.4mm = 96px，这个换算跟设备无关，所以能直接算出纸张的 CSS 像素宽度。
 * 241mm 是含两侧 8mm 走纸边距的整张针式纸，真正的排版区是里面的 225mm。
 */
const PAPER_WIDTH_MM = 241;
const PAPER_WIDTH_PX = (PAPER_WIDTH_MM / 25.4) * 96;

interface PrintPage {
  /** 本页固定 8 行，最后不足的位置用空对象补齐 */
  rows: DocLine[];
  /** 本页明细金额合计 */
  total: number;
}

export default function DocPrintPage() {
  const { id } = useParams();
  const [doc, setDoc] = useState<Record<string, any> | null>(null);
  const [loading, setLoading] = useState(true);
  const [printed, setPrinted] = useState(false);
  /** 正在把单据渲染成 PNG（生成期间按钮转圈、防重复点击） */
  const [exporting, setExporting] = useState(false);

  const shellRef = useRef<HTMLDivElement>(null);
  const pagesRef = useRef<HTMLDivElement>(null);
  /** 预览缩放倍率：1 表示按纸张原始大小预览 */
  const [previewScale, setPreviewScale] = useState(1);
  /** 缩放后容器需要补的高度（transform 不改变布局尺寸） */
  const [previewHeight, setPreviewHeight] = useState<number | null>(null);

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    try {
      setDoc(await docApi.detail(Number(id)));
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (doc) document.title = `${doc.docNo || ''} ${doc.docTypeName || ''}`;
  }, [doc]);

  /**
   * 手机 / 窄窗口预览：纸张是固定的 241mm，屏幕放不下时整体等比缩小，
   * 保证单据完整落在屏幕内，不会横向跑到屏幕外。
   *
   * 这里用 transform: scale() 而不是 zoom：zoom 是 2024 年才「新可用」的属性，
   * 仓库配的手持终端、旧版 iOS/Android WebView 上会失效，失效就直接横向溢出。
   * transform 只影响绘制、不影响布局（这是浏览器里最稳的做法），
   * 所以缩放后必须自己把容器高度补回来，否则下方会留一大块空白、也滚不动。
   */
  useLayoutEffect(() => {
    if (!doc) return;
    const shell = shellRef.current;
    if (!shell) return;

    const measure = () => {
      const cs = getComputedStyle(shell);
      const padding = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
      const available = shell.clientWidth - padding;
      if (available <= 0) return;

      // 只缩不放；向下取整到三位小数，避免四舍五入后反而挤出 1px
      const raw = Math.min(1, available / PAPER_WIDTH_PX);
      const next = Math.floor(raw * 1000) / 1000;
      setPreviewScale(next);
      const pagesHeight = pagesRef.current?.offsetHeight || 0;
      setPreviewHeight(next < 1 ? Math.ceil(pagesHeight * next) + 1 : null);
    };

    measure();
    // 旋转屏幕、改窗口大小、明细分页变化都要重新量
    const ro = new ResizeObserver(measure);
    ro.observe(shell);
    if (pagesRef.current) ro.observe(pagesRef.current);
    return () => ro.disconnect();
  }, [doc]);

  const lines: DocLine[] = doc?.lines || [];

  /**
   * 按 8 行一页切开，最后不足的补空行：
   * 「明细补齐」和正常明细行用同一套 tr 高度，不会再出现半截高的补行。
   */
  const pages = useMemo<PrintPage[]>(() => {
    const count = Math.max(1, Math.ceil(lines.length / ROWS_PER_PAGE));
    return Array.from({ length: count }, (_, pageIndex) => {
      const start = pageIndex * ROWS_PER_PAGE;
      const pageLines = lines.slice(start, start + ROWS_PER_PAGE);
      const rows = [...pageLines];
      while (rows.length < ROWS_PER_PAGE) rows.push({} as DocLine);
      return {
        rows,
        total: pageLines.reduce((sum, line) => sum + Number(line.amount || 0), 0),
      };
    });
  }, [lines]);

  /** 整张单据的合计，跨页累计 */
  const grandTotal = lines.reduce((s, l) => s + Number(l.amount || 0), 0);
  const paid = Number(doc?.paidAmount || 0);
  const owe = grandTotal - paid;

  const doPrint = async () => {
    if (!id) return;
    try {
      await docApi.printed(Number(id));
      setPrinted(true);
    } catch {
      /* 打印计数失败不阻断打印 */
    }
    window.setTimeout(() => window.print(), 120);
  };

  /** 把整张单据（全部分页、含二维码、签字栏）渲染成一张 PNG 下载 */
  const doDownloadPng = async () => {
    const sheet = pagesRef.current;
    if (!sheet) return;
    setExporting(true);
    try {
      const name = pngFileName(doc?.docTypeName || '单据', doc?.docNo);
      const result = await exportElementToPng(sheet, name);
      message.success(`已保存 ${result.fileName}（${result.width}×${result.height}）`);
    } catch (e) {
      message.error(`导出 PNG 失败：${(e as Error).message}`);
    } finally {
      setExporting(false);
    }
  };

  if (loading) {
    return (
      <div className="print-shell" style={{ display: 'flex', justifyContent: 'center', paddingTop: 120 }}>
        <Spin size="large" />
      </div>
    );
  }

  if (!doc) {
    return <div className="print-shell">单据不存在</div>;
  }

  const scaled = previewScale < 1 && previewHeight != null;
  const pagesStyle: CSSProperties | undefined = scaled
    ? {
        position: 'absolute',
        top: 0,
        left: 0,
        // 绝对定位时两个 auto margin 的行为不直观，这里明确归零，让纸张左边缘对齐容器
        margin: 0,
        transform: `scale(${previewScale})`,
        transformOrigin: 'top left',
      }
    : undefined;

  return (
    <div className="print-shell" ref={shellRef}>
      <div className="print-toolbar">
        <Space wrap>
          {printed && <span style={{ color: '#999', fontSize: 12 }}>已计入打印次数</span>}
          <Button icon={<CloseOutlined />} onClick={() => window.close()}>
            关闭
          </Button>
          <Button icon={<DownloadOutlined />} loading={exporting} onClick={doDownloadPng}>
            下载 PNG
          </Button>
          <Button type="primary" icon={<PrinterOutlined />} onClick={doPrint}>
            打印
          </Button>
        </Space>
      </div>

      {/* 缩放容器：屏幕够宽时纸张保持 241mm 并居中；放不下时由 JS 缩放并补足高度 */}
      <div
        className={`print-preview${scaled ? ' is-scaled' : ''}`}
        style={scaled ? { height: previewHeight } : undefined}
      >
        <div className="print-pages" ref={pagesRef} style={pagesStyle}>
          {pages.map((page, pageIndex) => {
            const pageNo = pageIndex + 1;
            return (
              <div className="print-paper" key={pageIndex}>
                <div className="print-sheet">
                  <div className="print-head">
                    <div className="print-head-side print-page-no">
                      {pages.length > 1 ? `第 ${pageNo} / ${pages.length} 页` : ''}
                    </div>
                    <div className="print-title">
                      {COMPANY.name}　{doc.docTypeName || '销售单'}
                    </div>
                    <div className="print-head-side print-qr">
                      <img src={qrcode} alt="收款二维码" />
                      {/* <img src={qrcode2} alt="收款二维码（备用）" /> */}
                    </div>
                  </div>

                  <div className="print-meta">
                    <div className="print-meta-col">
                      {/* <div className="print-meta-row">
                        <span className="print-meta-label">发货仓库：</span>
                        <span className="print-meta-value">{doc.warehouseName || ''}</span>
                      </div> */}
                      <div className="print-meta-row">
                        <span className="print-meta-label">客户名称：</span>
                        <span className="print-meta-value">{doc.partnerName || ''}</span>
                      </div>
                      <div className="print-meta-row">
                        <span className="print-meta-label">联系地址：</span>
                        <span className="print-meta-value">{doc.contactAddress || ''}</span>
                      </div>
                    </div>
                    <div className="print-meta-col">
                      <div className="print-meta-row">
                        <span className="print-meta-label">联系电话：</span>
                        <span className="print-meta-value">{doc.contactPhone || ''}</span>
                      </div>
                             <div className="print-meta-row">
                        <span className="print-meta-label">摘　　要：</span>
                        <span className="print-meta-value">{doc.summary || ''}</span>
                      </div>
                    </div>
                    <div className="print-meta-col">
                      <div className="print-meta-row">
                        <span className="print-meta-label">录单日期：</span>
                        <span className="print-meta-value">{doc.bizDate || ''}</span>
                      </div>
                      <div className="print-meta-row">
                        <span className="print-meta-label">单据编号：</span>
                        <span className="print-meta-value">{doc.docNo || ''}</span>
                      </div>
                    </div>
                  </div>

                  <table className="print-table">
                    <colgroup>
                      <col style={{ width: '7%' }} />
                      <col style={{ width: '25%' }} />
                      <col style={{ width: '13%' }} />
                      <col style={{ width: '9%' }} />
                      <col style={{ width: '7%' }} />
                      <col style={{ width: '9%' }} />
                      <col style={{ width: '10%' }} />
                      <col style={{ width: '11%' }} />
                      <col style={{ width: '9%' }} />
                    </colgroup>
                    <thead>
                      <tr>
                        <th>行号</th>
                        <th>存货名称</th>
                        <th>规格</th>
                        <th>颜色</th>
                        <th>单位</th>
                        <th>数量</th>
                        <th>单价</th>
                        <th>金额</th>
                        <th>备注</th>
                      </tr>
                    </thead>
                    <tbody>
                      {page.rows.map((l, i) => (
                        <tr key={i}>
                          <td className="center">
                            {l.itemName ? pageIndex * ROWS_PER_PAGE + i + 1 : ''}
                          </td>
                          <td>{l.itemName || ''}</td>
                          <td>{l.itemSpec || ''}</td>
                          <td>{l.itemColor || ''}</td>
                          <td className="center">{l.unitName || ''}</td>
                          <td className="num">{l.itemName ? Number(l.qty || 0).toFixed(2) : ''}</td>
                          <td className="num">{l.itemName ? fmtMoney(l.price) : ''}</td>
                          <td className="num">{l.itemName ? fmtMoney(l.amount) : ''}</td>
                          <td>{l.remark || ''}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="print-summary">
                        <td colSpan={7}>合计（大写）：{toChineseAmount(grandTotal)}</td>
                        <td colSpan={2} className="num">
                          ￥{fmtMoney(grandTotal)}
                        </td>
                      </tr>
                      <tr className="print-summary">
                        <td colSpan={4}>页小计：￥{fmtMoney(page.total)}</td>
                        <td colSpan={3}>欠款金额：￥{fmtMoney(owe)}</td>
                        <td colSpan={2}>备注：{doc.remark || ''}</td>
                      </tr>
                    </tfoot>
                  </table>

                  <div className="print-footer">
                    <div className="print-account">
                      <span>广西安特家具有限公司</span>
                      <span>地址：{COMPANY.address}</span>
                    </div>
                    <div className="print-sign">
                      <span className="print-sign-item">制单人：{doc.creatorName || ''}</span>
                      <span className="print-sign-item">经手人：{doc.handler || ''}</span>
                      <span className="print-sign-item">客户签字：＿＿＿＿＿＿＿＿</span>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
