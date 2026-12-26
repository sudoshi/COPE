# JournalAPI

All URIs are relative to *http://localhost:3000*

Method | HTTP request | Description
------------- | ------------- | -------------
[**apiV1JournalGet**](JournalAPI.md#apiv1journalget) | **GET** /api/v1/journal/ | List authenticated patient journal entries
[**apiV1JournalIdGet**](JournalAPI.md#apiv1journalidget) | **GET** /api/v1/journal/{id} | Get a single journal entry
[**apiV1JournalIdPatch**](JournalAPI.md#apiv1journalidpatch) | **PATCH** /api/v1/journal/{id} | Update a patient journal entry body or sharing state
[**apiV1JournalIdSharePatch**](JournalAPI.md#apiv1journalidsharepatch) | **PATCH** /api/v1/journal/{id}/share | Toggle care-team sharing for a journal entry
[**apiV1JournalPost**](JournalAPI.md#apiv1journalpost) | **POST** /api/v1/journal/ | Create or upsert today journal entry


# **apiV1JournalGet**
```swift
    open class func apiV1JournalGet(page: Int? = nil, limit: Int? = nil, completion: @escaping (_ data: ApiV1PatientsMeGet200Response?, _ error: Error?) -> Void)
```

List authenticated patient journal entries

### Example
```swift
// The following code samples are still beta. For any issue, please report via http://github.com/OpenAPITools/openapi-generator/issues/new
import COPEOpenAPI

let page = 987 // Int |  (optional) (default to 1)
let limit = 987 // Int |  (optional) (default to 20)

// List authenticated patient journal entries
JournalAPI.apiV1JournalGet(page: page, limit: limit) { (response, error) in
    guard error == nil else {
        print(error)
        return
    }

    if (response) {
        dump(response)
    }
}
```

### Parameters

Name | Type | Description  | Notes
------------- | ------------- | ------------- | -------------
 **page** | **Int** |  | [optional] [default to 1]
 **limit** | **Int** |  | [optional] [default to 20]

### Return type

[**ApiV1PatientsMeGet200Response**](ApiV1PatientsMeGet200Response.md)

### Authorization

[bearerAuth](../README.md#bearerAuth)

### HTTP request headers

 - **Content-Type**: Not defined
 - **Accept**: application/json

[[Back to top]](#) [[Back to API list]](../README.md#documentation-for-api-endpoints) [[Back to Model list]](../README.md#documentation-for-models) [[Back to README]](../README.md)

# **apiV1JournalIdGet**
```swift
    open class func apiV1JournalIdGet(id: UUID, completion: @escaping (_ data: ApiV1PatientsMeGet200Response?, _ error: Error?) -> Void)
```

Get a single journal entry

### Example
```swift
// The following code samples are still beta. For any issue, please report via http://github.com/OpenAPITools/openapi-generator/issues/new
import COPEOpenAPI

let id = 987 // UUID | 

// Get a single journal entry
JournalAPI.apiV1JournalIdGet(id: id) { (response, error) in
    guard error == nil else {
        print(error)
        return
    }

    if (response) {
        dump(response)
    }
}
```

### Parameters

Name | Type | Description  | Notes
------------- | ------------- | ------------- | -------------
 **id** | **UUID** |  | 

### Return type

[**ApiV1PatientsMeGet200Response**](ApiV1PatientsMeGet200Response.md)

### Authorization

[bearerAuth](../README.md#bearerAuth)

### HTTP request headers

 - **Content-Type**: Not defined
 - **Accept**: application/json

[[Back to top]](#) [[Back to API list]](../README.md#documentation-for-api-endpoints) [[Back to Model list]](../README.md#documentation-for-models) [[Back to README]](../README.md)

# **apiV1JournalIdPatch**
```swift
    open class func apiV1JournalIdPatch(id: UUID, apiV1JournalIdPatchRequest: ApiV1JournalIdPatchRequest, completion: @escaping (_ data: ApiV1PatientsMeGet200Response?, _ error: Error?) -> Void)
```

Update a patient journal entry body or sharing state

### Example
```swift
// The following code samples are still beta. For any issue, please report via http://github.com/OpenAPITools/openapi-generator/issues/new
import COPEOpenAPI

let id = 987 // UUID | 
let apiV1JournalIdPatchRequest = _api_v1_journal__id__patch_request(body: "body_example", isSharedWithCareTeam: false, expectedUpdatedAt: Date()) // ApiV1JournalIdPatchRequest | 

// Update a patient journal entry body or sharing state
JournalAPI.apiV1JournalIdPatch(id: id, apiV1JournalIdPatchRequest: apiV1JournalIdPatchRequest) { (response, error) in
    guard error == nil else {
        print(error)
        return
    }

    if (response) {
        dump(response)
    }
}
```

### Parameters

Name | Type | Description  | Notes
------------- | ------------- | ------------- | -------------
 **id** | **UUID** |  | 
 **apiV1JournalIdPatchRequest** | [**ApiV1JournalIdPatchRequest**](ApiV1JournalIdPatchRequest.md) |  | 

### Return type

[**ApiV1PatientsMeGet200Response**](ApiV1PatientsMeGet200Response.md)

### Authorization

[bearerAuth](../README.md#bearerAuth)

### HTTP request headers

 - **Content-Type**: application/json
 - **Accept**: application/json

[[Back to top]](#) [[Back to API list]](../README.md#documentation-for-api-endpoints) [[Back to Model list]](../README.md#documentation-for-models) [[Back to README]](../README.md)

# **apiV1JournalIdSharePatch**
```swift
    open class func apiV1JournalIdSharePatch(id: UUID, apiV1JournalIdSharePatchRequest: ApiV1JournalIdSharePatchRequest, completion: @escaping (_ data: ApiV1PatientsMeGet200Response?, _ error: Error?) -> Void)
```

Toggle care-team sharing for a journal entry

### Example
```swift
// The following code samples are still beta. For any issue, please report via http://github.com/OpenAPITools/openapi-generator/issues/new
import COPEOpenAPI

let id = 987 // UUID | 
let apiV1JournalIdSharePatchRequest = _api_v1_journal__id__share_patch_request(shared: false, expectedUpdatedAt: Date()) // ApiV1JournalIdSharePatchRequest | 

// Toggle care-team sharing for a journal entry
JournalAPI.apiV1JournalIdSharePatch(id: id, apiV1JournalIdSharePatchRequest: apiV1JournalIdSharePatchRequest) { (response, error) in
    guard error == nil else {
        print(error)
        return
    }

    if (response) {
        dump(response)
    }
}
```

### Parameters

Name | Type | Description  | Notes
------------- | ------------- | ------------- | -------------
 **id** | **UUID** |  | 
 **apiV1JournalIdSharePatchRequest** | [**ApiV1JournalIdSharePatchRequest**](ApiV1JournalIdSharePatchRequest.md) |  | 

### Return type

[**ApiV1PatientsMeGet200Response**](ApiV1PatientsMeGet200Response.md)

### Authorization

[bearerAuth](../README.md#bearerAuth)

### HTTP request headers

 - **Content-Type**: application/json
 - **Accept**: application/json

[[Back to top]](#) [[Back to API list]](../README.md#documentation-for-api-endpoints) [[Back to Model list]](../README.md#documentation-for-models) [[Back to README]](../README.md)

# **apiV1JournalPost**
```swift
    open class func apiV1JournalPost(apiV1JournalPostRequest: ApiV1JournalPostRequest, completion: @escaping (_ data: ApiV1PatientsMeGet200Response?, _ error: Error?) -> Void)
```

Create or upsert today journal entry

### Example
```swift
// The following code samples are still beta. For any issue, please report via http://github.com/OpenAPITools/openapi-generator/issues/new
import COPEOpenAPI

let apiV1JournalPostRequest = _api_v1_journal__post_request(title: "title_example", body: "body_example", moodAtWriting: 123, isSharedWithCareTeam: false, tags: ["tags_example"], createOnly: false) // ApiV1JournalPostRequest | 

// Create or upsert today journal entry
JournalAPI.apiV1JournalPost(apiV1JournalPostRequest: apiV1JournalPostRequest) { (response, error) in
    guard error == nil else {
        print(error)
        return
    }

    if (response) {
        dump(response)
    }
}
```

### Parameters

Name | Type | Description  | Notes
------------- | ------------- | ------------- | -------------
 **apiV1JournalPostRequest** | [**ApiV1JournalPostRequest**](ApiV1JournalPostRequest.md) |  | 

### Return type

[**ApiV1PatientsMeGet200Response**](ApiV1PatientsMeGet200Response.md)

### Authorization

[bearerAuth](../README.md#bearerAuth)

### HTTP request headers

 - **Content-Type**: application/json
 - **Accept**: application/json

[[Back to top]](#) [[Back to API list]](../README.md#documentation-for-api-endpoints) [[Back to Model list]](../README.md#documentation-for-models) [[Back to README]](../README.md)

