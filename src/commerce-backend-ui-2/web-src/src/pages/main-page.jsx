import { useIms } from "@adobe/aio-commerce-lib-admin-ui/web";
import { Suspense, use } from "react";

import { makeApi } from "#web/api.js";
import { Alert } from "#web/components/controls.jsx";
import {
  IntegrationPage,
  PageLoading,
} from "#web/components/integration-page.jsx";
import { readFirst } from "#web/first-read.js";

let cache = { ims: null, promise: null };
function firstRead(ims) {
  if (cache.ims !== ims) {
    const api = makeApi(ims);
    cache = {
      ims,
      promise: readFirst(api).then(
        (read) => ({ api, error: read.trouble, initial: read.initial }),
        (e) => ({ failed: e.message }),
      ),
    };
  }
  return cache.promise;
}

function LoadedPage({ ims }) {
  const outcome = use(firstRead(ims));
  if (outcome.failed) {
    return (
      <div className="erp-page">
        <Alert title="The integration’s page could not load">
          {outcome.failed}
        </Alert>
      </div>
    );
  }
  return (
    <IntegrationPage
      api={outcome.api}
      initial={outcome.initial}
      initialError={outcome.error}
    />
  );
}

export function MainPage() {
  const { data: ims, error: imsError } = useIms();
  if (imsError) {
    return (
      <div className="erp-page">
        <Alert title="The integration’s page could not load">
          {imsError.message}
        </Alert>
      </div>
    );
  }
  return (
    <Suspense fallback={<PageLoading />}>
      <LoadedPage ims={ims} />
    </Suspense>
  );
}
