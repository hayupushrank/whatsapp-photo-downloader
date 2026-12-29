/**
 * ============================================================================
 * WHATSAPP WEB DOM SELECTORS (ISOLATED MODULE)
 * ============================================================================
 * All WhatsApp Web selectors live here and prefer semantic attributes
 * (#pane-side, #main, aria-label, data-pre-plain-text, data-id, title, role)
 * instead of obfuscated CSS class names.
 */
const SELECTORS = {
    chatListPane: '#pane-side',

    chatFilterTabs: [
        '#side [role="tablist"] button',
        '#side [role="tablist"] [role="tab"]',
        '#side button[id$="-filter"]',
    ],

    chatListRow: '#pane-side [role="listitem"], #pane-side [role="row"]',

    qrCodeIndicators: [
        'canvas[aria-label*="Scan" i]',
        'canvas[aria-label*="QR" i]',
        'div[data-ref]',
        '[data-testid="qrcode"]',
    ],

    sidebarSearchBox: [
        'div[role="textbox"][contenteditable="true"][data-tab="3"]',
        'input[data-tab="3"]',
        '#side input[type="search"]',
        '#side input[type="text"]',
        '#side input[role="textbox"]',
        '#side input[aria-label*="Search" i]',
        '#side input[aria-label*="Cari" i]',
        '#side input[placeholder*="Search" i]',
        '#side input[placeholder*="Cari" i]',
        '#side div[contenteditable="true"][role="textbox"]',
        '#side [aria-label*="Search" i][contenteditable="true"]',
        '#side [aria-label*="Cari" i][contenteditable="true"]',
        '#side div[contenteditable="true"]',
        'input[aria-label*="Search or start" i]',
        'input[aria-label*="Cari atau mulai" i]',
        'input[placeholder*="Search or start" i]',
        'input[placeholder*="Cari atau mulai" i]',
        '[role="textbox"][aria-label*="Search" i]',
        '[role="textbox"][aria-label*="Cari" i]',
    ],

    sidebarSearchTrigger: [
        '#side button[aria-label*="Search" i]',
        '#side button[aria-label*="Cari" i]',
        '#side div[role="button"][aria-label*="Search" i]',
        '#side div[role="button"][aria-label*="Cari" i]',
        '#side span[data-icon="search-refreshed"]',
        '#side span[data-icon="search-alt"]',
        '#side span[data-icon="search"]',
    ],

    mainPanel: '#main',
    mainHeaderTitle: [
        '#main header [data-testid="conversation-info-header-chat-title"]',
        '#main header h1',
        '#main header h2',
        '#main header [dir="auto"]',
        '#main header span[title]',
    ],

    mainHeaderSearchButton: [
        '#main header button[data-testid="conversation-header-search"]',
        '#main header button[aria-label*="Search" i]',
        '#main header button[aria-label*="Cari" i]',
        '#main header div[role="button"][aria-label*="Search" i]',
        '#main header div[role="button"][aria-label*="Cari" i]',
        '#main header span[data-icon="search-refreshed"]',
        '#main header span[data-icon="search-alt"]',
        '#main header span[data-icon="search"]',
    ],

    inChatSearchCloseButton: [
        'div[data-testid="search-drawer"] button[aria-label*="Close" i]',
        'div[data-testid="search-drawer"] button[aria-label*="Tutup" i]',
        'div[data-testid="msg-search-drawer"] button[aria-label*="Close" i]',
        'div[data-testid="msg-search-drawer"] button[aria-label*="Tutup" i]',
        'button[aria-label*="Close search" i]',
        'button[aria-label*="Tutup pencarian" i]',
    ],

    dialogOverlay: 'div[data-wds-dialog-overlay="true"]',
    loadingSpinner: '#main [role="progressbar"], #main svg circle[stroke-dasharray]',

    messageScrollContainer: [
        '#main div[data-testid="conversation-panel-messages"]',
        '#main div[role="application"]',
        '#main div[tabindex="0"][class]',
    ],

    messageRow: '#main div[data-id]',
    prePlainText: '[data-pre-plain-text]',
    messageImage: 'img[src^="blob:"], img[src^="data:image/"]',

    captionText: [
        'span[data-testid*="album-caption"]',
        'span[data-testid="selectable-text"]',
        'span.selectable-text',
        'div[data-testid="media-caption-text"]',
        'span[dir="ltr"]',
        'span[dir="auto"]',
    ],

    authorLabel: '[data-testid="author"]',
    albumGridCell: 'div[data-testid="media-album-grid-cell"]',
    albumOverflowBadge: 'span[data-testid="media-album-overflow-count-container"]',

    mediaViewerRoot: [
        'div[data-testid="media-viewer-modal"]',
        'div[data-testid="media-viewer"]',
        'div[role="dialog"]',
        'div[data-animate-media-viewer="true"]',
    ],

    albumDrawerRoot: [
        'div[data-testid="album-drawer"]',
        'div[data-testid="media-album-drawer"]',
    ],

    albumDrawerBackButton: [
        'button[aria-label*="Back" i]',
        'button[aria-label*="Kembali" i]',
        'div[role="button"][aria-label*="Back" i]',
        'div[role="button"][aria-label*="Kembali" i]',
        'span[data-icon="back"]',
        'span[data-icon="back-refreshed"]',
    ],

    mediaViewerNextButton: [
        'div[data-testid="media-viewer-modal"] button[aria-label="Next"]',
        'div[data-testid="media-viewer-modal"] button[aria-label*="Next" i]',
        'div[data-testid="media-viewer-modal"] button[aria-label*="Berikutnya" i]',
        'div[data-testid="media-viewer-modal"] button[aria-label*="Selanjutnya" i]',
        'button[aria-label*="Next" i]',
        'button[aria-label*="Berikutnya" i]',
        'span[data-icon="chevron-right"]',
        'span[data-icon="next"]',
    ],

    mediaViewerCaption: [
        'div[data-testid="media-viewer-modal"] span[data-testid="media-caption"]',
        'span[data-testid="media-caption"]',
        'div[data-testid="media-viewer"] span[data-testid="selectable-text"]',
        'div[data-testid="media-viewer"] span.selectable-text',
        'div[data-testid="media-caption-text"]',
        'div[role="dialog"] span.selectable-text',
    ],

    mediaViewerDownloadButton: [
        'div[data-testid="media-viewer-modal"] button[aria-label*="Download" i]',
        'div[data-testid="media-viewer-modal"] button[aria-label*="Unduh" i]',
        'button[aria-label*="Download" i]',
        'button[aria-label*="Unduh" i]',
        'div[role="button"][aria-label*="Download" i]',
        'div[role="button"][aria-label*="Unduh" i]',
        'span[data-icon="download"]',
        'span[data-icon="download-refreshed"]',
    ],

    mediaViewerCloseButton: [
        'div[data-testid="media-viewer-modal"] button[aria-label="Close"]',
        'div[data-testid="media-viewer-modal"] button[aria-label*="Close" i]',
        'div[data-testid="media-viewer-modal"] button[aria-label*="Tutup" i]',
        'button[aria-label*="Close" i]',
        'button[aria-label*="Tutup" i]',
        'div[role="button"][aria-label*="Close" i]',
        'div[role="button"][aria-label*="Tutup" i]',
        'span[data-icon="x-viewer"]',
        'span[data-icon="x"]',
    ],
};

module.exports = { SELECTORS };
