/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

use std::{
    cell::Cell,
    cmp,
    fmt::Debug,
    ops::{ControlFlow, Deref},
    sync::Arc,
    time::Duration,
};

use http::{Method, Request};
use moz_http::{Response, StatusCode};
use ms_graph_tb::{
    Nullable, Operation,
    batching::{BatchRequest, BatchResponse},
    notnull,
    types::public_error_response::PublicErrorResponse,
};
use operation_queue::{OperationQueue, QueuedOperation};
use protocol_shared::{
    ServerType,
    authentication::authentication_provider::AuthenticationProvider,
    client::ProtocolClient,
    error::ProtocolError,
    operation_sender::{OperationRequestOptions, OperationSender, ResponseProcessor},
};
use url::Url;
use uuid::Uuid;
use xpcom::RefPtr;

use crate::error::XpComGraphError;

mod change_flag_status;
mod change_read_status;
mod change_read_status_all;
mod check_connectivity;
mod copy_folder;
mod copy_message;
mod create_calendar_event;
mod create_folder;
mod create_message;
mod delete_folder;
mod delete_message;
mod detect_calendars;
mod empty_folder;
mod get_message;
mod mark_as_junk;
mod move_folder;
mod move_message;
mod send_message;
mod sync_calendar_items;
mod sync_folder_hierarchy;
mod sync_messages_for_folder;
mod update_folder;

// Graph only supports a single maximum batch size.
// See <https://learn.microsoft.com/en-us/graph/json-batching>
const GRAPH_MAXIMUM_BATCH_SIZE: usize = 20;

/// The minimum amont of time to wait before retrying a request that's being
/// throttled/rate-limited. Set to 30s.
const MIN_BACKOFF: Duration = Duration::from_secs(30);

/// The maximum amont of time to wait before retrying a request that's being
/// throttled/rate-limited. Set to 1h.
const MAX_BACKOFF: Duration = Duration::from_secs(3600);

/// The factor by which to multiply the amount of time to wait between retries
/// for a request that's being throttled/rate-limited.
const EXP_BACKOFF_FACTOR: u32 = 2;

/// The minimum amount of time to allow for throttling from a Retry-After header
/// in a response.
const MIN_THROTTLE: Duration = Duration::from_secs(1);

/// A [`ResponseProcessor`] that calculates the amount of time to wait if the
/// request is being rate-limited (as indicated by a 429 status code).
///
/// If the response includes a `Retry-After` header expressed in seconds, we
/// make the [`OperationSender`] wait for that amount of time (capped at
/// [`MAX_BACKOFF`]). Otherwise, we make it perform [exponential backoff]
/// instead. This backoff starts at [`MIN_BACKOFF`], and is capped at
/// [`MAX_BACKOFF`], increasing each time using the multiplication factor
/// defined in [`EXP_BACKOFF_FACTOR`].
///
/// [exponential backoff]: https://en.wikipedia.org/wiki/Exponential_backoff
struct GraphResponseProcessor {
    next_backoff: Duration,
}

impl GraphResponseProcessor {
    pub(crate) fn new() -> GraphResponseProcessor {
        GraphResponseProcessor {
            next_backoff: MIN_BACKOFF,
        }
    }

    /// Calculates the amount of time to wait before performing the next retry.
    ///
    /// This function also ensures the delay doesn't exceed [`MAX_BACKOFF`], and
    /// updates the current [`GraphResponseProcessor`] so the next backoff delay
    /// (if necessary) is correctly calculated.
    fn backoff_delay(&mut self) -> Duration {
        let backoff_delay = self.next_backoff;

        let next_backoff = backoff_delay.saturating_mul(EXP_BACKOFF_FACTOR);
        let next_backoff = cmp::min(next_backoff, MAX_BACKOFF);
        self.next_backoff = next_backoff;

        backoff_delay
    }
}

/// Reads the delay specified by the response's `Retry-After` header, if any.
///
/// Only the delay-seconds form of the header is supported, since it is the
/// only one documented for Graph. `None` is returned if the header is missing
/// or its value can't be parsed.
fn retry_after_delay(resp: &Response) -> Option<Duration> {
    let values = resp.header("Retry-After").ok()?;
    let seconds = values.first()?.trim().parse::<u64>().ok()?;

    Some(Duration::from_secs(seconds))
}

/// Check if the given error response indicates we should invalidate our sync
/// state token and try again.
///
/// There are two known sources of token invalidation this attempts to detect:
///
/// 1. Any HTTP 410 response is interpreted as a [synchronization reset], since
///    those are not documented to have any particular body.
///
/// 2. Any error response whose body contains an error code value matched by
///    [`is_expired_token_graph_code`], which detects [expired tokens].
///
/// [synchronization reset]: https://learn.microsoft.com/en-us/graph/delta-query-overview#synchronization-reset
/// [expired tokens]: https://learn.microsoft.com/en-us/graph/delta-query-overview#token-duration
fn response_invalidates_token(err: &XpComGraphError) -> bool {
    let XpComGraphError::Protocol(ProtocolError::Http(moz_http::Error::StatusCode {
        status,
        response,
    })) = err
    else {
        return false;
    };

    if let StatusCode(410) = status {
        return true;
    }

    // If we encounter any errors while processing, we can just return false
    // and expect the caller to use the original error.
    let Ok(PublicErrorResponse { error: Some(error) }) = serde_json::from_slice(response.body())
    else {
        return false;
    };

    if is_expired_token_graph_code(&error.code)
        || error
            .details
            .iter()
            .flatten()
            .any(|d| is_expired_token_graph_code(&d.code))
    {
        return true;
    }

    if let Some(error) = error.inner_error {
        is_expired_token_graph_code(&error.code)
            || error
                .details
                .iter()
                .flatten()
                .any(|d| is_expired_token_graph_code(&d.code))
    } else {
        false
    }
}

/// Returns true if the given Graph error code is one of the error codes known
/// to indicate an [expired delta sync token].
///
/// The docs say that `code` is "a machine-readable value that you can take a
/// dependency on in your code", but the live docs don't document the possible
/// values anywhere any more. The values in this function come from an archived,
/// [prior version of the docs].
///
/// [expired delta sync token]: https://learn.microsoft.com/en-us/graph/delta-query-overview#token-duration
/// [prior version of the docs]: https://github.com/microsoft/microsoft-graph-docs-1/blob/main/concepts/errors.md
fn is_expired_token_graph_code(code: &Option<Nullable<String>>) -> bool {
    matches!(
        code,
        notnull!(code) if (code == "resyncRequired" || code == "syncStateNotFound")
    )
}

impl ResponseProcessor for GraphResponseProcessor {
    type ReturnValue = Response;
    type Error = XpComGraphError;

    fn handles_error_status(&self, status: StatusCode) -> bool {
        // Let the graph client handle token invalidation and rate limiting.
        matches!(status.0, 410 | 429)
    }

    async fn check_response_for_error(
        &mut self,
        name: &str,
        resp: Response,
    ) -> Result<ControlFlow<Self::ReturnValue, Duration>, Self::Error> {
        let code = resp.status()?;

        // If we're getting rate-limited, figure out how long to wait and
        // instruct the `OperationSender` to wait for that amount of time.
        // Otherwise, check if the response code indicates an error and return
        // the response if not.
        let ret = if let StatusCode(429) = code {
            let delay = match retry_after_delay(&resp) {
                Some(delay) => {
                    log::debug!("Rate-limit hit: {name}, server requested a delay of {delay:?}");
                    // Only allow values in the range [MIN_THROTTLE, MAX_BACKOFF].
                    cmp::min(cmp::max(delay, MIN_THROTTLE), MAX_BACKOFF)
                }
                None => {
                    log::debug!("Rate-limit hit: {name}, using exponential backoff");
                    self.backoff_delay()
                }
            };
            ControlFlow::Continue(delay)
        } else {
            log::debug!("Request is not being rate-limited: {name}");
            resp.error_from_status().map(ControlFlow::Break)?
        };

        Ok(ret)
    }
}

/// The result from a Graph operation, containing either the HTTP response or an
/// error.
type GraphOperationResult = Result<Response, XpComGraphError>;

/// The Graph implementation of the [`QueuedOperation`] trait. It wraps around a
/// [`Request`].
pub(crate) struct QueuedGraphOperation<ServerT: ServerType + 'static> {
    operation_id: Uuid,
    request: Request<Vec<u8>>,
    sender: Cell<Option<oneshot::Sender<GraphOperationResult>>>,
    options: OperationRequestOptions,
    op_sender: Arc<OperationSender<ServerT>>,
}

impl<ServerT> QueuedGraphOperation<ServerT>
where
    ServerT: ServerType + 'static,
{
    /// Create a new [`QueuedGraphOperation`] and return it, along a channel
    /// [`Receiver`] that will be used to communicate the operation's result to
    /// the consumer.
    ///
    /// [`Receiver`]: oneshot::Receiver
    pub(crate) fn new(
        request: Request<Vec<u8>>,
        options: OperationRequestOptions,
        op_sender: Arc<OperationSender<ServerT>>,
    ) -> (Self, oneshot::Receiver<GraphOperationResult>) {
        let (snd, rcv) = oneshot::channel();

        let operation_id = Uuid::new_v4();
        let op = QueuedGraphOperation {
            operation_id,
            request,
            sender: Cell::new(Some(snd)),
            options,
            op_sender,
        };

        (op, rcv)
    }

    /// The unique ID associated with this operation.
    ///
    /// In general, this is useful for tracing an operation through application phases.
    pub(crate) fn id(&self) -> &Uuid {
        &self.operation_id
    }

    /// The name for this operation.
    ///
    /// Generated by concatenating the request's method and URI, e.g. "GET /me".
    pub(crate) fn name(&self) -> String {
        format!("{} {}", self.request.method(), self.request.uri())
    }

    /// Communicates the given [`QueuedGraphOperation`] to the listener through
    /// the channel that was created by [`QueuedGraphOperation::new`].
    fn send_result(&self, res: GraphOperationResult) {
        match self.sender.take() {
            Some(sender) => {
                if let Err(err) = sender.send(res) {
                    log::error!("error communicating the result of a queued request: {err}");
                }
            }
            None => log::error!(
                "trying to send result for operation {} on already used oneshot channel",
                self.name()
            ),
        }
    }
}

impl<ServerT> QueuedOperation for QueuedGraphOperation<ServerT>
where
    ServerT: ServerType + 'static,
{
    async fn perform(&self) {
        let resp_processor = GraphResponseProcessor::new();

        let res = self
            .op_sender
            .send_request(
                &self.operation_id,
                &self.name(),
                &self.request,
                &self.options,
                resp_processor,
            )
            .await;

        self.send_result(res);
    }
}

// `Cell` only implements `Debug` if the inner type also implements `Copy`
// (which isn't the case here), so we need a custom implementation that leaves
// it out of the debug output.
impl<ServerT> Debug for QueuedGraphOperation<ServerT>
where
    ServerT: ServerType + 'static,
{
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("QueuedEwsOperation")
            .field("operation_id", &self.operation_id)
            .field("request", &self.request)
            .field("options", &self.options)
            .finish()
    }
}

pub(crate) struct XpComGraphClient<ServerT: ServerType + 'static> {
    queue: OperationQueue,
    op_sender: Arc<OperationSender<ServerT>>,
    user_id: String,
}

impl<ServerT: ServerType> XpComGraphClient<ServerT> {
    pub(crate) fn new(
        server: RefPtr<ServerT>,
        base_url: Url,
    ) -> Result<XpComGraphClient<ServerT>, XpComGraphError> {
        let user_id = AuthenticationProvider::username(server.deref())?.to_string();

        let op_sender = OperationSender::new(base_url.clone(), server)?;
        let op_sender = Arc::new(op_sender);

        // According to
        // https://learn.microsoft.com/en-us/graph/throttling-limits#outlook-service-limits
        // The maximum number of concurrent connections allowed per mailbox is
        // 4.
        let queue =
            OperationQueue::new(|fut| moz_task::spawn_local("graph_operation_queue", fut).detach());
        queue.start(4).map_err(ProtocolError::from)?;

        Ok(XpComGraphClient {
            queue,
            op_sender,
            user_id,
        })
    }

    /// Checks whether the client is still running (i.e. at least one of the
    /// operation queue's runners is still active).
    pub(crate) fn running(&self) -> bool {
        self.queue.running()
    }

    /// Checks whether the client is fully idle, i.e. it's not doing anything
    /// besides waiting for new operations to be triggered.
    pub(crate) fn idle(&self) -> bool {
        self.queue.idle()
    }

    /// Return the [`Url`] that serves as the Graph API base, including the required API version.
    ///
    /// Note that the final value for this URL must be computed at the time of access since
    /// internally, the operation sender has an observer that can change the base URL based on the
    /// Exchange URL configuration, and the exchange URL configuration does not contain the API
    /// version component.
    pub(crate) fn base_api_url(&self) -> Result<Url, XpComGraphError> {
        let mut api_url = self.op_sender.base_url();

        // The ms_graph_tb crate is built from the Graph 1.0 API specification.
        // Incoming configuration is assumed to exclude the API version, so it
        // needs to be added to the base endpoint for all API calls here.
        {
            let mut api_path = api_url
                .path_segments_mut()
                .or(Err(nserror::NS_ERROR_MALFORMED_URI))?;
            api_path.push("v1.0");
        }

        Ok(api_url)
    }

    /// Return the [`Url`] that serves as the Graph API Batch request base.
    pub(crate) fn base_batch_api_url(&self) -> Result<Url, XpComGraphError> {
        let mut batch_api_url = self.base_api_url()?;

        {
            let mut batch_api_path = batch_api_url
                .path_segments_mut()
                .or(Err(nserror::NS_ERROR_MALFORMED_URI))?;
            batch_api_path.push("$batch");
        }

        Ok(batch_api_url)
    }

    /// Return the user ID associated with the client.
    pub(crate) fn user_id(&self) -> &String {
        &self.user_id
    }

    async fn send_request<Op>(
        &self,
        operation: Op,
        options: OperationRequestOptions,
    ) -> Result<Response, XpComGraphError>
    where
        Op: Operation,
    {
        let request = operation.build_request()?;
        self.send_raw_request_with_queue(request, options).await
    }

    async fn send_batch_request_json_response<Op>(
        &self,
        operations: Vec<Op>,
        options: OperationRequestOptions,
    ) -> Result<Vec<Op::Response>, XpComGraphError>
    where
        Op: Operation,
        Op::Response: Default,
    {
        let mut results: Vec<Op::Response> = Vec::new();

        // Consume the vector into a vector of blocks with the correct blocksize.
        let mut iter = operations.into_iter();
        let blocks: Vec<Vec<_>> = std::iter::from_fn(|| {
            let block: Vec<_> = iter.by_ref().take(GRAPH_MAXIMUM_BATCH_SIZE).collect();
            if block.is_empty() { None } else { Some(block) }
        })
        .collect();

        // Send each block.
        for block in blocks {
            let batch_request = BatchRequest::new(block);

            let resource_url = self.base_batch_api_url()?;

            let body = serde_json::to_vec(&batch_request).map_err(XpComGraphError::Json)?;

            let request = Request::builder()
                .method(Method::POST)
                .uri(resource_url.as_str())
                .header("Content-Type", "application/json")
                .body(body)
                .map_err(ProtocolError::from)?;

            let batch_response = self.send_raw_request_with_queue(request, options).await?;

            let batch_response: BatchResponse<Op::Response> =
                BatchResponse::new_from_json_slice(batch_response.body())
                    .map_err(XpComGraphError::Json)?;

            let responses = batch_response
                .responses
                .into_iter()
                .filter(|response| response.status.is_success())
                .map(|response| response.body);

            results.extend(responses);
        }

        Ok(results)
    }

    async fn send_request_json_response<Op>(
        &self,
        operation: Op,
        options: OperationRequestOptions,
    ) -> Result<Op::Response, XpComGraphError>
    where
        Op: Operation,
    {
        let response = self.send_request(operation, options).await?;
        let mut response_body = response.body();
        if response_body.is_empty() {
            // If the endpoint returns an empty (0 bytes) response, we'll
            // hit a parse error because `serde_json` doesn't know how to
            // handle empty byte slices. In this case, we give it something
            // that parses as the unit type (`()`), since that's the only
            // case in which an empty body would be a valid response.
            response_body = "null".as_bytes();
        }

        let value: Op::Response =
            serde_json::from_slice(response_body).map_err(XpComGraphError::Json)?;
        Ok(value)
    }

    async fn send_raw_request_with_queue(
        &self,
        request: Request<Vec<u8>>,
        options: OperationRequestOptions,
    ) -> Result<Response, XpComGraphError> {
        // We might be following e.g. an `@odata.nextLink`, which includes an
        // origin, so we want to make sure we're staying on the same server, and
        // not subject to HTTPS downgrades.
        let request_host = request.uri().host();
        let server_url = self.base_api_url()?;
        let expected_host = server_url.host_str();
        if request_host != expected_host {
            return Err(XpComGraphError::Processing {
                message: format!(
                    "expected request to {expected_host:?}, got request to {request_host:?}"
                ),
            });
        }
        let request_is_https = request.uri().scheme() == Some(&http::uri::Scheme::HTTPS);
        let https_is_expected = server_url.scheme() != "http";
        if !request_is_https && https_is_expected {
            return Err(XpComGraphError::Processing {
                message: "https downgrade attempt detected".into(),
            });
        }

        let (queued_op, rcv) = QueuedGraphOperation::new(request, options, self.op_sender.clone());

        let operation_id = *queued_op.id();
        let operation_name = queued_op.name();

        log::info!("Enqueueing operation {operation_id}: type = {operation_name}",);

        self.queue
            .enqueue(Box::new(queued_op))
            .await
            .map_err(ProtocolError::from)?;
        let result = rcv.await;

        log::info!("Queued operation {operation_id} completed: type = {operation_name}",);

        result.map_err(ProtocolError::from)?
    }
}

impl<ServerT: ServerType> ProtocolClient for XpComGraphClient<ServerT> {
    async fn shutdown(self: Arc<XpComGraphClient<ServerT>>) {
        // Tell the queue to stop its workers.
        self.queue.stop().await;

        // Send the shutdown signal to the operation sender so it can start
        // cleaning up.
        self.op_sender.shutdown().await;
    }
}

/// Provides the `required` method for `Option<T>` and `Option<Nullable<T>>`.
trait Required<T> {
    /// Unwrap the value, whether nullable or not, returning an
    /// [`XpComGraphError::Processing`] error if the value is not present or
    /// null.
    ///
    /// The `err` message should typically be the field expected to be present.
    ///
    /// Nullable types will often require an annotation to disambiguate which
    /// implementation should be used, if the type checker can't figure it out
    /// from context. E.g., `let id: String = foo.id.required("foo id")?;`.
    fn required(self, err: &str) -> Result<T, XpComGraphError>;
}

impl<T> Required<T> for Option<T> {
    fn required(self, err: &str) -> Result<T, XpComGraphError> {
        self.ok_or_else(|| XpComGraphError::Processing {
            message: format!("expected field missing: {err}"),
        })
    }
}

impl<T> Required<T> for Option<Option<T>> {
    fn required(self, err: &str) -> Result<T, XpComGraphError> {
        self.flatten().ok_or_else(|| XpComGraphError::Processing {
            message: format!("expected field missing: {err}"),
        })
    }
}
