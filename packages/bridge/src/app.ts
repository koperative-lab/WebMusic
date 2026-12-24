// @webmusic/bridge/app — an app as a page (DEC-092, DEC-142, DEC-155): the page's
// schema, `mountApp`, which draws it and runs what it says over the app's
// project, and the page an app is exported as. Uses `/component/element`, so
// it needs @webmusic/ui installed as that entry does.
export {
  BOX_LAYOUTS, FACE_PROPERTIES, IMAGE_PROPERTIES, LAYOUT_PROPERTIES, PAGE_CSS_LIMIT, PLACE_PROPERTIES, SIZE_PROPERTIES, TEXT_LEVELS, TEXT_PROPERTIES,
  isImageSource, isNodeStyle, nodeLabel, pageCssProblem, pageNodes, pageScenes, pageStyleSheet, parseAppPage, readInteraction, readSource,
  type AppAction, type AppCondition, type AppEventRef, type AppGrid, type AppField, type AppFilter, type AppFormat, type AppInteraction, type AppMotion, type AppPage,
  type AppSessionCommand, type AppSessionReading, type AppSource, type AppTrigger, type AppValueRef, type BoxLayout, type BoxNode, type ComponentNode,
  type ImageNode, type NodeStyle, type PageNode, type TextLevel, type TextNode,
} from './app/page';
export {APP_PAGE_CSS, appPageMarkup, formatAppValue, mountApp, passesFilter, type AppExportOptions, type AppHandle, type AppLoadResult, type MountAppOptions} from './app/mount';
export {
  APP_DOCUMENT_SCHEMA, APP_DOCUMENT_VERSION, AppDocumentError, BROWSER_DOCUMENT_LIMIT, base64ToBytes, browserDocumentStore, bytesToBase64, downloadFile, fileDocumentStore, parseAppDocument,
  type AppDocument, type AppDocumentStore, type AppDocumentTake,
} from './app/document';
export {appPageSource, type AppPageOptions} from './app/source';
export {onsetsSequence, scoreTempoMap, tempoFromBeats} from './app/tempo';
