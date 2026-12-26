# PreVisitAPI

All URIs are relative to *http://localhost:3000*

Method | HTTP request | Description
------------- | ------------- | -------------
[**apiV1PreVisitCurrentAgendaPut**](PreVisitAPI.md#apiv1previsitcurrentagendaput) | **PUT** /api/v1/pre-visit/current/agenda | Update and optionally share the patient Pre-Visit Story agenda
[**apiV1PreVisitCurrentGet**](PreVisitAPI.md#apiv1previsitcurrentget) | **GET** /api/v1/pre-visit/current | Get patient 14-day Pre-Visit Story digest and editable agenda


# **apiV1PreVisitCurrentAgendaPut**
```swift
    open class func apiV1PreVisitCurrentAgendaPut(apiV1PreVisitCurrentAgendaPutRequest: ApiV1PreVisitCurrentAgendaPutRequest, completion: @escaping (_ data: ApiV1PatientsMeGet200Response?, _ error: Error?) -> Void)
```

Update and optionally share the patient Pre-Visit Story agenda

### Example
```swift
// The following code samples are still beta. For any issue, please report via http://github.com/OpenAPITools/openapi-generator/issues/new
import COPEOpenAPI

let apiV1PreVisitCurrentAgendaPutRequest = _api_v1_pre_visit_current_agenda_put_request(items: [_api_v1_pre_visit_current_agenda_put_request_items_inner(id: "id_example", text: "text_example", included: false, source: "source_example")], sharedWithCareTeam: false, baseRevision: 123) // ApiV1PreVisitCurrentAgendaPutRequest | 

// Update and optionally share the patient Pre-Visit Story agenda
PreVisitAPI.apiV1PreVisitCurrentAgendaPut(apiV1PreVisitCurrentAgendaPutRequest: apiV1PreVisitCurrentAgendaPutRequest) { (response, error) in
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
 **apiV1PreVisitCurrentAgendaPutRequest** | [**ApiV1PreVisitCurrentAgendaPutRequest**](ApiV1PreVisitCurrentAgendaPutRequest.md) |  | 

### Return type

[**ApiV1PatientsMeGet200Response**](ApiV1PatientsMeGet200Response.md)

### Authorization

[bearerAuth](../README.md#bearerAuth)

### HTTP request headers

 - **Content-Type**: application/json
 - **Accept**: application/json

[[Back to top]](#) [[Back to API list]](../README.md#documentation-for-api-endpoints) [[Back to Model list]](../README.md#documentation-for-models) [[Back to README]](../README.md)

# **apiV1PreVisitCurrentGet**
```swift
    open class func apiV1PreVisitCurrentGet(completion: @escaping (_ data: ApiV1PatientsMeGet200Response?, _ error: Error?) -> Void)
```

Get patient 14-day Pre-Visit Story digest and editable agenda

### Example
```swift
// The following code samples are still beta. For any issue, please report via http://github.com/OpenAPITools/openapi-generator/issues/new
import COPEOpenAPI


// Get patient 14-day Pre-Visit Story digest and editable agenda
PreVisitAPI.apiV1PreVisitCurrentGet() { (response, error) in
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
This endpoint does not need any parameter.

### Return type

[**ApiV1PatientsMeGet200Response**](ApiV1PatientsMeGet200Response.md)

### Authorization

[bearerAuth](../README.md#bearerAuth)

### HTTP request headers

 - **Content-Type**: Not defined
 - **Accept**: application/json

[[Back to top]](#) [[Back to API list]](../README.md#documentation-for-api-endpoints) [[Back to Model list]](../README.md#documentation-for-models) [[Back to README]](../README.md)

