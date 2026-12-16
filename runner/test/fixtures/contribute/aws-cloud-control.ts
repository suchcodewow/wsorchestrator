/**
 * Cloud Control answers shaped as the API returns them (JSON 1.0, `Properties`
 * as a JSON string), for a workshop account `111122223333` in us-west-2.
 * Invented, but each field name is the CloudFormation schema's own.
 */

export const ACCOUNT = "111122223333";
export const REGION = "us-west-2";

/** `ListResources` by type name. A type missing here lists nothing. */
export const LISTS: Record<string, unknown> = {
  // S3 lists only the primary identifier, so the reader has to GetResource.
  "AWS::S3::Bucket": {
    TypeName: "AWS::S3::Bucket",
    ResourceDescriptions: [{ Identifier: "lab-artifacts-ab12", Properties: '{"BucketName":"lab-artifacts-ab12"}' }],
  },
  "AWS::IAM::Role": {
    TypeName: "AWS::IAM::Role",
    ResourceDescriptions: [
      { Identifier: "AWSServiceRoleForAmazonEKS", Properties: '{"RoleName":"AWSServiceRoleForAmazonEKS"}' },
      { Identifier: "OrganizationAccountAccessRole", Properties: '{"RoleName":"OrganizationAccountAccessRole"}' },
      { Identifier: "lab-deployer", Properties: '{"RoleName":"lab-deployer"}' },
    ],
  },
  // Lambda's list carries the full configuration.
  "AWS::Lambda::Function": {
    TypeName: "AWS::Lambda::Function",
    ResourceDescriptions: [
      {
        Identifier: "orders-api",
        Properties: JSON.stringify({
          FunctionName: "orders-api",
          Arn: `arn:aws:lambda:${REGION}:${ACCOUNT}:function:orders-api`,
          Role: `arn:aws:iam::${ACCOUNT}:role/lab-deployer`,
          Runtime: "nodejs22.x",
          Handler: "index.handler",
          Environment: { Variables: { DB_PASSWORD: "hunter2", LOG_LEVEL: "debug" } },
          LastModified: "2026-12-01T10:00:00.000+0000",
          RevisionId: "4a1c6d3e",
          SnapStart: { ApplyOn: "None" },
        }),
      },
    ],
  },
  "AWS::ECS::TaskDefinition": {
    TypeName: "AWS::ECS::TaskDefinition",
    ResourceDescriptions: [
      {
        Identifier: `arn:aws:ecs:${REGION}:${ACCOUNT}:task-definition/web:3`,
        Properties: JSON.stringify({
          TaskDefinitionArn: `arn:aws:ecs:${REGION}:${ACCOUNT}:task-definition/web:3`,
          Family: "web",
          ContainerDefinitions: [
            {
              Name: "web",
              Image: `${ACCOUNT}.dkr.ecr.${REGION}.amazonaws.com/web:latest`,
              Environment: [
                { Name: "API_TOKEN", Value: "tok-123" },
                { Name: "PORT", Value: "8080" },
              ],
              Secrets: [{ Name: "DB_PASSWORD", ValueFrom: `arn:aws:secretsmanager:${REGION}:${ACCOUNT}:secret:db-AbCdEf` }],
            },
          ],
        }),
      },
    ],
  },
};

/** `GetResource` by `<type>|<identifier>`. */
export const GETS: Record<string, unknown> = {
  "AWS::S3::Bucket|lab-artifacts-ab12": {
    TypeName: "AWS::S3::Bucket",
    ResourceDescription: {
      Identifier: "lab-artifacts-ab12",
      Properties: JSON.stringify({
        BucketName: "lab-artifacts-ab12",
        Arn: "arn:aws:s3:::lab-artifacts-ab12",
        DomainName: "lab-artifacts-ab12.s3.amazonaws.com",
        VersioningConfiguration: { Status: "Enabled" },
        Tags: [{ Key: "Name", Value: "Lab artifacts" }],
      }),
    },
  },
  "AWS::IAM::Role|lab-deployer": {
    TypeName: "AWS::IAM::Role",
    ResourceDescription: {
      Identifier: "lab-deployer",
      Properties: JSON.stringify({
        RoleName: "lab-deployer",
        Path: "/",
        Arn: `arn:aws:iam::${ACCOUNT}:role/lab-deployer`,
        RoleId: "AROAEXAMPLEID",
        AssumeRolePolicyDocument: {
          Statement: [{ Effect: "Allow", Principal: { Service: "lambda.amazonaws.com" }, Action: "sts:AssumeRole" }],
        },
      }),
    },
  },
};

/** Types the account refuses to list, and how. */
export const REFUSALS: Record<string, { status: number; body: unknown }> = {
  "AWS::DynamoDB::Table": {
    status: 400,
    body: { __type: "com.amazon.cloudapiservice#AccessDeniedException", Message: "User is not authorized to perform: dynamodb:ListTables" },
  },
  "AWS::ApiGatewayV2::Api": {
    status: 400,
    body: {
      __type: "com.amazon.cloudapiservice#UnsupportedActionException",
      Message: "Resource type AWS::ApiGatewayV2::Api does not support LIST action",
    },
  },
};

export const ASSUME_ROLE_XML = `<AssumeRoleResponse xmlns="https://sts.amazonaws.com/doc/2011-06-15/">
  <AssumeRoleResult>
    <Credentials>
      <AccessKeyId>ASIAMEMBEREXAMPLE</AccessKeyId>
      <SecretAccessKey>memberSecretExample</SecretAccessKey>
      <SessionToken>memberSessionTokenExample</SessionToken>
      <Expiration>2026-12-16T13:00:00Z</Expiration>
    </Credentials>
  </AssumeRoleResult>
</AssumeRoleResponse>`;
