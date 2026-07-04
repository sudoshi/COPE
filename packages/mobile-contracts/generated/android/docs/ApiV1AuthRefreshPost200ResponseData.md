
# ApiV1AuthRefreshPost200ResponseData

## Properties
| Name | Type | Description | Notes |
| ------------ | ------------- | ------------- | ------------- |
| **accessToken** | **kotlin.String** |  |  |
| **refreshToken** | **kotlin.String** |  |  |
| **patientId** | [**java.util.UUID**](java.util.UUID.md) |  |  [optional] |
| **clinicianId** | [**java.util.UUID**](java.util.UUID.md) |  |  [optional] |
| **orgId** | [**java.util.UUID**](java.util.UUID.md) |  |  [optional] |
| **role** | [**inline**](#Role) |  |  [optional] |
| **mfaRequired** | **kotlin.Boolean** |  |  [optional] |
| **partialToken** | **kotlin.String** |  |  [optional] |
| **mustChangePassword** | **kotlin.Boolean** |  |  [optional] |
| **user** | [**ApiV1AuthRegisterPost201ResponseDataUser**](ApiV1AuthRegisterPost201ResponseDataUser.md) |  |  [optional] |


<a id="Role"></a>
## Enum: role
| Name | Value |
| ---- | ----- |
| role | patient, clinician, admin, researcher |



