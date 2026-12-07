/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

use nserror::{NS_OK, nsresult};
use nsstring::{nsACString, nsCString};
use xpcom::{RefPtr, interfaces::IGraphEventDescription, xpcom_method};

use crate::error::ProtocolError;

/// The content type of an event's description.
#[derive(Debug, Clone, Copy)]
pub enum EventDescriptionContentType {
    Text,
    Html,
}

impl TryFrom<i32> for EventDescriptionContentType {
    type Error = ProtocolError;

    /// Attempts to map one of the `IGraphEventDescription::ContentType*`
    /// variants to a [`EventDescriptionContentType`] variant.
    fn try_from(value: i32) -> Result<Self, Self::Error> {
        match value {
            IGraphEventDescription::ContentTypeText => Ok(Self::Text),
            IGraphEventDescription::ContentTypeHTML => Ok(Self::Html),
            _ => Err(ProtocolError::Processing {
                message: format!("invalid content type value \"{value}\" for event description"),
            }),
        }
    }
}

impl From<EventDescriptionContentType> for i32 {
    /// Convert the current [`EventDescriptionContentType`] into a
    /// `IGraphEventDescription::ContentType*` variant
    fn from(value: EventDescriptionContentType) -> Self {
        match value {
            EventDescriptionContentType::Text => IGraphEventDescription::ContentTypeText,
            EventDescriptionContentType::Html => IGraphEventDescription::ContentTypeHTML,
        }
    }
}

/// The description/body of a calendar event.
#[xpcom::xpcom(implement(IGraphEventDescription), atomic)]
pub struct EventDescription {
    pub content: String,
    pub content_type: EventDescriptionContentType,
}

impl EventDescription {
    /// Instantiates a new [`EventDescription`] using the provided content and
    /// content type.
    pub fn new(content: String, content_type: EventDescriptionContentType) -> RefPtr<Self> {
        EventDescription::allocate(InitEventDescription {
            content,
            content_type,
        })
    }

    /// Instantiate an [`EventDescription`] from an [`IGraphEventDescription`]
    /// received through an XPCOM call.
    pub fn from_xpcom(ptr: &IGraphEventDescription) -> Result<RefPtr<Self>, ProtocolError> {
        let ptr = RefPtr::new(ptr);

        let mut content = nsCString::new();
        let mut content_type = 0i32;

        // SAFETY: `content` points to memory that's valid throughout the function call.
        unsafe { ptr.GetContent(&raw mut *content) }.to_result()?;

        // SAFETY: `content_type` points to memory that's valid throughout the function call.
        unsafe { ptr.GetContentType(&raw mut content_type) }.to_result()?;

        let content_type = content_type.try_into()?;
        Ok(EventDescription::new(content.to_string(), content_type))
    }

    xpcom_method!(content => GetContent() -> nsACString);
    fn content(&self) -> Result<nsCString, nsresult> {
        Ok(nsCString::from(&self.content))
    }

    xpcom_method!(content_type => GetContentType() -> i32);
    fn content_type(&self) -> Result<i32, nsresult> {
        Ok(self.content_type.into())
    }
}
